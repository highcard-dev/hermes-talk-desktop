use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use sherpa_onnx::{KeywordSpotter, KeywordSpotterConfig};
use std::{path::Path, sync::mpsc, time::Duration};
use tauri::{Emitter, Manager};

// SentencePiece unigram tokenization via maximum log probability.
pub fn keywords(text: &str, vocab: &str) -> Result<String, String> {
    let scores = include_str!("../resources/model/scores.txt")
        .lines()
        .map(|n| n.parse::<f32>().unwrap());
    let ranks: std::collections::HashMap<_, _> = scores
        .zip(vocab.lines())
        .filter_map(|(i, l)| Some((l.split_whitespace().next()?, i)))
        .collect();
    let mut list = Vec::new();
    for phrase in text.lines().map(str::trim).filter(|p| !p.is_empty()) {
        if phrase.len() > 64
            || !phrase
                .chars()
                .all(|c| c.is_ascii_alphabetic() || c == ' ' || c == '\'')
        {
            return Err("Use English letters and spaces, up to 64 characters per phrase.".into());
        }
        let mut line = vec![];
        for word in phrase.split_whitespace() {
            let word = match word.to_ascii_uppercase().as_str() {
                "LUGH" => "LOU".into(),
                "OK" => "OKAY".into(),
                w => w.to_string(),
            };
            let source = format!("▁{word}");
            let mut best = vec![(f32::NEG_INFINITY, 0); source.len() + 1];
            best[0].0 = 0.;
            for (i, _) in source.char_indices() {
                for j in i + 1..=source.len() {
                    if let Some(rank) = source.get(i..j).and_then(|k| ranks.get(k)) {
                        let score = best[i].0 + rank;
                        if score > best[j].0 {
                            best[j] = (score, i);
                        }
                    }
                }
            }
            let mut end = source.len();
            let mut pieces = vec![];
            while end > 0 {
                let (score, start) = best[end];
                if !score.is_finite() {
                    return Err("Unsupported phrase".into());
                }
                pieces.push(source[start..end].to_string());
                end = start;
            }
            line.extend(pieces.into_iter().rev());
        }
        list.push(line.join(" "));
    }
    if list.is_empty() || list.len() > 16 {
        return Err("Enter 1 to 16 wake phrases.".into());
    }
    Ok(list.join("\n") + "\n")
}
pub fn detector(dir: &Path, phrases: &str, sensitivity: u8) -> Result<KeywordSpotter, String> {
    let mut cfg = KeywordSpotterConfig::default();
    let file = |s: &str| Some(dir.join(s).to_string_lossy().to_string());
    cfg.model_config.transducer.encoder = file("encoder.onnx");
    cfg.model_config.transducer.decoder = file("decoder.onnx");
    cfg.model_config.transducer.joiner = file("joiner.onnx");
    cfg.model_config.tokens = file("tokens.txt");
    cfg.model_config.num_threads = 1;
    cfg.keywords_buf = Some(keywords(
        phrases,
        &std::fs::read_to_string(dir.join("tokens.txt")).map_err(|_| "Missing wake model")?,
    )?);
    // Keep the default threshold near 0.03 and give the lower half of
    // the slider a wide range for rejecting similar sounding names.
    cfg.keywords_threshold = 0.03 * 10_f32.powf((50.0 - f32::from(sensitivity.min(100))) / 50.0);
    cfg.num_trailing_blanks = 3;
    cfg.keywords_score = 3.5;
    KeywordSpotter::create(&cfg).ok_or("Wake model failed".into())
}
pub fn devices() -> Vec<String> {
    cpal::default_host()
        .input_devices()
        .into_iter()
        .flatten()
        .filter_map(|d| d.name().ok())
        .collect()
}
fn stream<T: cpal::SizedSample + Send>(
    dev: &cpal::Device,
    cfg: &cpal::StreamConfig,
    tx: mpsc::SyncSender<Vec<f32>>,
) -> Result<cpal::Stream, String>
where
    f32: cpal::FromSample<T>,
{
    let ch = cfg.channels as usize;
    let err = tx.clone();
    dev.build_input_stream(
        cfg,
        move |samples: &[T], _| {
            let _ = tx.try_send(
                samples
                    .chunks_exact(ch)
                    .map(|p| p[0].to_sample::<f32>())
                    .collect(),
            );
        },
        move |_| {
            let _ = err.try_send(vec![]);
        },
        None,
    )
    .map_err(|_| "Check microphone permission".into())
}
pub struct Listener(mpsc::Sender<()>, Option<std::thread::JoinHandle<()>>);
impl Drop for Listener {
    fn drop(&mut self) {
        let _ = self.0.send(());
        if let Some(h) = self.1.take() {
            let _ = h.join();
        }
    }
}
pub fn start(app: tauri::AppHandle, cfg: crate::Config, calling: bool) -> Listener {
    let (tx, rx) = mpsc::channel();
    let h = std::thread::spawn(move || {
        if let Err(e) = listen(&app, cfg, rx, calling) {
            let _ = app.emit("mic-error", e);
        }
    });
    Listener(tx, Some(h))
}
fn listen(
    app: &tauri::AppHandle,
    cfg: crate::Config,
    stop: mpsc::Receiver<()>,
    calling: bool,
) -> Result<(), String> {
    let dir = app
        .path()
        .resource_dir()
        .map_err(|_| "Missing resources")?
        .join("resources/model");

    let host = cpal::default_host();
    let dev = if cfg.mic.is_empty() {
        host.default_input_device()
    } else {
        host.input_devices()
            .ok()
            .and_then(|mut ds| ds.find(|d| d.name().ok().as_ref() == Some(&cfg.mic)))
    }
    .ok_or("Microphone unavailable")?;
    let input = dev
        .default_input_config()
        .map_err(|_| "Check input device")?;
    let conf = input.config();
    let (tx, rx) = mpsc::sync_channel(12);
    let audio = match input.sample_format() {
        cpal::SampleFormat::F32 => stream::<f32>(&dev, &conf, tx),
        cpal::SampleFormat::I16 => stream::<i16>(&dev, &conf, tx),
        cpal::SampleFormat::U16 => stream::<u16>(&dev, &conf, tx),
        _ => Err("Unsupported microphone format".into()),
    }?;
    audio.play().map_err(|_| "Cannot start microphone")?;
    if calling {
        let mut batch = Vec::new();
        while stop.try_recv().is_err() {
            let frame = rx
                .recv_timeout(Duration::from_secs(1))
                .map_err(|_| "Microphone stopped")?;
            if frame.is_empty() {
                return Err("Microphone disconnected".into());
            }
            batch.extend(frame);
            if batch.len() >= conf.sample_rate.0 as usize / 40 {
                app.emit("samples", (conf.sample_rate.0, &batch))
                    .map_err(|_| "Audio delivery failed")?;
                batch.clear();
            }
        }
        return Ok(());
    }
    let kws = detector(&dir, &cfg.phrases, cfg.sensitivity)?;
    let s = kws.create_stream();
    let _ = app.emit("armed", ());
    let mut last = std::time::Instant::now();
    while stop.try_recv().is_err() {
        let Ok(frame) = rx.recv_timeout(Duration::from_millis(100)) else {
            if last.elapsed().as_secs() > 4 {
                return Err("Microphone stopped".into());
            }
            continue;
        };
        last = std::time::Instant::now();
        if frame.is_empty() {
            return Err("Microphone disconnected".into());
        }
        s.accept_waveform(conf.sample_rate.0 as i32, &frame);
        while kws.is_ready(&s) {
            kws.decode(&s);
            if kws.get_result(&s).is_some_and(|r| !r.keyword.is_empty()) {
                drop(audio);
                let _ = app.emit("wake", ());
                return Ok(());
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "Requires synthetic audio from scripts/wake-test.sh"]
    fn detect_wave() {
        let Some(path) = std::env::var_os("WAKE_WAV") else {
            return;
        };
        let d = detector(
            Path::new("resources/model"),
            &std::env::var("PHRASES").unwrap(),
            50,
        )
        .unwrap();
        let s = d.create_stream();
        s.accept_waveform(16000, &[0.; 8000]);
        let wav = sherpa_onnx::Wave::read(path.to_str().unwrap()).unwrap();
        s.accept_waveform(wav.sample_rate(), wav.samples());
        s.accept_waveform(16000, &[0.; 16000]);
        s.input_finished();
        let mut detected = false;
        while d.is_ready(&s) {
            d.decode(&s);
            detected |= d.get_result(&s).is_some_and(|r| !r.keyword.is_empty());
        }
        assert_eq!(detected, std::env::var_os("NEGATIVE").is_none())
    }
    #[test]
    fn phrases() {
        let tokens = std::fs::read_to_string("resources/model/tokens.txt").unwrap();
        assert!(keywords(" ", &tokens).is_err());
        assert_eq!(
            keywords("Hello world", &tokens).unwrap(),
            "▁HE LL O ▁WORLD\n"
        );
        assert_eq!(keywords("Ok Lugh", &tokens), keywords("okay lou", &tokens));
    }
}
