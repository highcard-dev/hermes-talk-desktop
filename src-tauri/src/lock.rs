#[cfg(target_os = "macos")]
pub fn locked() -> bool {
    use std::ffi::c_void;
    type Ptr = *const c_void;
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGSessionCopyCurrentDictionary() -> Ptr;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithCString(alloc: Ptr, s: *const i8, encoding: u32) -> Ptr;
        fn CFDictionaryGetValue(dict: Ptr, key: Ptr) -> Ptr;
        fn CFRelease(obj: Ptr);
        static kCFBooleanTrue: Ptr;
    }
    // Both Create and Copy return owned objects. The dictionary owns the Boolean.
    unsafe {
        let dict = CGSessionCopyCurrentDictionary();
        if dict.is_null() {
            return true;
        }
        let key = CFStringCreateWithCString(
            std::ptr::null(),
            c"CGSSessionScreenIsLocked".as_ptr(),
            0x08000100,
        );
        let locked = CFDictionaryGetValue(dict, key) == kCFBooleanTrue;
        CFRelease(key);
        CFRelease(dict);
        locked
    }
}
#[cfg(windows)]
pub fn locked() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn OpenInputDesktop(flags: u32, inherit: i32, access: u32) -> isize;
        fn CloseDesktop(handle: isize) -> i32;
    }
    unsafe {
        let desk = OpenInputDesktop(0, 0, 0x0100);
        if desk == 0 {
            return true;
        }
        CloseDesktop(desk);
        false
    }
}
