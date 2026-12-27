//! Meldet der Oberfläche, wenn das System den Bildschirm sperrt. Mit App-Passwort sperrt sie dann auch Thesarium.
//!
//! Das ist ein Zusatz zur Sperre nach einer Pause (`useAutoLock.ts`). Kommt vom System nichts, zum Beispiel auf einem
//! schlanken Linux ohne Bildschirmschoner, greift weiterhin die Pause.

use tauri::{AppHandle, Emitter};

const EVENT: &str = "screen-locked";

/// Aufruf aus dem Hauptthread, macOS liefert die Meldung dorthin.
pub fn watch(app: &AppHandle) {
    let app = app.clone();
    system::watch(move || {
        let _ = app.emit_to("main", EVENT, ());
    });
}

#[cfg(target_os = "macos")]
mod system {
    use objc2::rc::Retained;
    use objc2::runtime::NSObject;
    use objc2::{define_class, msg_send, sel, AllocAnyThread, DefinedClass};
    use objc2_foundation::{ns_string, NSDistributedNotificationCenter, NSNotification, NSNotificationSuspensionBehavior};

    struct Callback(Box<dyn Fn()>);

    define_class!(
        // SAFETY: NSObject stellt keine Bedingungen an Unterklassen.
        #[unsafe(super(NSObject))]
        #[ivars = Callback]
        struct Observer;

        impl Observer {
            // SAFETY: Die Mitteilungszentrale ruft die Methode mit genau diesem einen Argument auf.
            #[unsafe(method(screenLocked:))]
            fn screen_locked(&self, _notification: &NSNotification) {
                (self.ivars().0)();
            }
        }
    );

    pub fn watch(locked: impl Fn() + 'static) {
        let observer = Observer::alloc().set_ivars(Callback(Box::new(locked)));
        // SAFETY: `init` von NSObject passt zu dieser Klasse.
        let observer: Retained<Observer> = unsafe { msg_send![super(observer), init] };
        // Ohne „sofort“ hält macOS die Meldung zurück, bis Thesarium wieder im Vordergrund ist, also bis nach dem Entsperren.
        // SAFETY: Die Methode gibt es oben mit passendem Argument.
        unsafe {
            NSDistributedNotificationCenter::defaultCenter().addObserver_selector_name_object_suspensionBehavior(
                &observer,
                sel!(screenLocked:),
                Some(ns_string!("com.apple.screenIsLocked")),
                None,
                NSNotificationSuspensionBehavior::DeliverImmediately,
            );
        }
        // Gilt, solange Thesarium läuft.
        std::mem::forget(observer);
    }
}

/// Windows schickt die Meldung an ein Fenster. Dieses hier ist unsichtbar und tut sonst nichts.
#[cfg(windows)]
mod system {
    use std::cell::OnceCell;
    use std::ptr::null;
    use std::thread;

    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::RemoteDesktop::{WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW, HWND_MESSAGE, MSG, WM_WTSSESSION_CHANGE, WNDCLASSW,
        WTS_SESSION_LOCK,
    };

    thread_local! {
        static LOCKED: OnceCell<Box<dyn Fn()>> = const { OnceCell::new() };
    }

    unsafe extern "system" fn handle(window: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        if message == WM_WTSSESSION_CHANGE && w == WTS_SESSION_LOCK as WPARAM {
            LOCKED.with(|locked| {
                if let Some(locked) = locked.get() {
                    locked();
                }
            });
        }
        // SAFETY: Alle Werte kommen unverändert von Windows.
        unsafe { DefWindowProcW(window, message, w, l) }
    }

    pub fn watch(locked: impl Fn() + Send + 'static) {
        thread::spawn(move || {
            LOCKED.with(|slot| drop(slot.set(Box::new(locked))));
            let name: Vec<u16> = "ThesariumBildschirmsperre\0".encode_utf16().collect();
            // SAFETY: `name` lebt, solange dieser Thread läuft, und `handle` hat die verlangte Form.
            unsafe {
                let class = WNDCLASSW { lpfnWndProc: Some(handle), lpszClassName: name.as_ptr(), ..std::mem::zeroed() };
                RegisterClassW(&class);
                let window = CreateWindowExW(0, name.as_ptr(), null(), 0, 0, 0, 0, 0, HWND_MESSAGE, std::mem::zeroed(), std::mem::zeroed(), null());
                if window.is_null() || WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION) == 0 {
                    eprintln!("Thesarium erfährt nicht, wann der Bildschirm gesperrt wird");
                    return;
                }
                let mut message: MSG = std::mem::zeroed();
                while GetMessageW(&mut message, std::mem::zeroed(), 0, 0) > 0 {
                    DispatchMessageW(&message);
                }
            }
        });
    }
}

/// GNOME, KDE, Cinnamon und MATE melden es alle mit `ActiveChanged`, nur unter verschiedenen Namen.
#[cfg(target_os = "linux")]
mod system {
    use std::thread;
    use std::time::Duration;

    use zbus::blocking::{Connection, MessageIterator};
    use zbus::message::Type;
    use zbus::MatchRule;

    pub fn watch(locked: impl Fn() + Send + 'static) {
        // Reißt die Verbindung ab, fängt Thesarium neu an. Ein anderes Programm kann das mit einer einzigen Nachricht auslösen
        // (RUSTSEC-2026-0724). Ohne Sitzungsbus endet es.
        thread::spawn(move || loop {
            if let Err(e) = Connection::session().and_then(|connection| listen(&connection, &locked)) {
                eprintln!("Thesarium erfährt nicht, wann der Bildschirm gesperrt wird: {e}");
                return;
            }
            thread::sleep(Duration::from_secs(2));
        });
    }

    /// Kehrt zurück, sobald die Verbindung abreißt.
    fn listen(connection: &Connection, locked: &dyn Fn()) -> zbus::Result<()> {
        let rule = MatchRule::builder().msg_type(Type::Signal).member("ActiveChanged")?.build();
        for message in MessageIterator::for_match_rule(rule, connection, None)? {
            let Ok(message) = message else { break };
            let from_screen_saver = message.header().interface().is_some_and(|name| name.as_str().ends_with(".ScreenSaver"));
            if from_screen_saver && message.body().deserialize::<bool>().unwrap_or(false) {
                locked();
            }
        }
        Ok(())
    }
}
