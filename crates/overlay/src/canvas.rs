//! A `Canvas` made of the SDK's overlay.

use std::{
    cell::RefCell,
    collections::BTreeMap,
    mem,
    sync::mpsc::{Sender, channel},
    time::Instant,
};

use anyhow::{Context, Result, anyhow};
use futures::{
    StreamExt,
    channel::mpsc::{UnboundedSender, unbounded},
};
use model::{Canvas, CanvasEvent, Cursor, Failure, FailureKind, Layers, Rect, Texture};
use overlay_sdk::{Dll, Error, Event, Fence, InputEvent, Layer, Overlay, Shared};

/// Blocking. `load` brings the DLL into the game, once the game is ours alone.
pub fn inside(pid: u32, dll: &str, load: impl FnOnce() -> Result<()> + Send + 'static) -> Result<Canvas> {
    let (events, seen) = unbounded();
    let (answer, loaded) = channel();
    let load = {
        let answer = answer.clone();
        move || {
            let result = load();
            let done = result.is_ok();
            let _ = answer.send(result);
            done.then_some(()).ok_or("the DLL did not load")
        }
    };
    let overlay = Overlay::inside(pid, Dll::by(dll, load), teller(pid, events, answer)).context("start the overlay's thread")?;
    loaded.recv().context("the overlay's thread ended")??;
    Ok(Canvas { layers: Box::new(Shown { overlay, layers: RefCell::default() }), events: seen.boxed() })
}

/// The first GPU, which GPUI draws on.
const OURS: u64 = 0;

/// Of the GPU with this LUID, for the log.
fn name(luid: u64) -> String {
    // SAFETY: a plain query.
    let desc = overlay_gpu::adapter(luid).and_then(|gpu| Ok(unsafe { gpu.GetDesc() }?));
    desc.map_or_else(|_| "an unknown GPU".into(), |desc| String::from_utf16_lossy(&desc.Description).trim_end_matches('\0').to_owned())
}

/// Its own end ends `events`; one before the DLL loaded is the `answer`.
fn teller(pid: u32, events: UnboundedSender<CanvasEvent>, answer: Sender<Result<()>>) -> impl FnMut(Event) + Send + 'static {
    let (started, mut ready, mut gpu) = (Instant::now(), false, 0);
    move |event| {
        let tell = |event| drop(events.unbounded_send(event));
        match event {
            Event::Frame { size: (width, height), adapter } => {
                if mem::replace(&mut gpu, adapter) != adapter {
                    let ours = overlay_gpu::adapter(OURS).and_then(|gpu| overlay_gpu::id_of(&gpu));
                    if ours.is_ok_and(|ours| ours != adapter) {
                        log::warn!("overlay: the game in process {pid} draws on {}, Impulse on {}", name(adapter), name(OURS));
                        return tell(CanvasEvent::OtherGpu);
                    }
                    log::info!("overlay: the game in process {pid} draws on {}, as Impulse does", name(adapter));
                }
                if !mem::replace(&mut ready, true) {
                    log::debug!("overlay: ours in process {pid} is ready in {} ms", started.elapsed().as_millis());
                    tell(CanvasEvent::Ready);
                }
                tell(CanvasEvent::Resized { width, height });
            }
            Event::Input { layer, event: InputEvent { message, wparam, lparam }, .. } => {
                tell(CanvasEvent::Input { layer: layer as u32, message, wparam: wparam as usize, lparam: lparam as isize });
            }
            Event::Closed(Err(error)) => {
                log::warn!("overlay: ours in process {pid} ended: {error}");
                let kind = if error == Error::Gone { FailureKind::GameExited } else { FailureKind::Refused };
                let _ = answer.send(Err(anyhow!(error).context(Failure::new(kind))));
            }
            Event::Interactive(_) | Event::Closed(Ok(())) => {}
        }
    }
}

struct Shown {
    overlay: Overlay,
    /// A higher one lies in front.
    layers: RefCell<BTreeMap<u32, Layer>>,
}

impl Shown {
    fn with(&self, layer: u32, act: impl FnOnce(&Layer)) {
        act(self.layers.borrow_mut().entry(layer).or_insert_with(|| {
            let layer = self.overlay.layer(layer as i32);
            layer.input(false);
            layer
        }));
    }
}

impl Layers for Shown {
    fn show(&self, layer: u32, Rect { x, y, .. }: Rect, Texture { handle, width, height, ready, .. }: Texture) {
        let ready = ready.map(|model::Fence { handle, value }| Fence { handle, value });
        let texture = overlay_sdk::Texture { shared: Shared { handle, width, height }, ready };
        self.with(layer, |layer| layer.show([x, y], texture));
    }

    fn hide(&self, layer: u32) {
        if let Some(layer) = self.layers.borrow().get(&layer) {
            layer.hide();
        }
    }

    fn interact(&self, layer: u32, on: bool) {
        self.with(layer, |layer| layer.input(on));
    }

    fn block(&self, on: bool) {
        self.overlay.interactive(on);
    }

    fn cursor(&self, layer: u32, cursor: Cursor) {
        self.with(layer, |layer| layer.cursor(shape(cursor)));
    }
}

fn shape(cursor: Cursor) -> overlay_sdk::Cursor {
    use overlay_sdk::Cursor as Shape;
    match cursor {
        Cursor::Arrow => Shape::Arrow,
        Cursor::Text => Shape::Text,
        Cursor::Cross => Shape::Cross,
        Cursor::Hand => Shape::Hand,
        Cursor::ResizeLeftRight => Shape::ResizeLeftRight,
        Cursor::ResizeUpDown => Shape::ResizeUpDown,
        Cursor::ResizeFalling => Shape::ResizeFalling,
        Cursor::ResizeRising => Shape::ResizeRising,
        Cursor::NotAllowed => Shape::NotAllowed,
    }
}

#[cfg(test)]
#[test]
fn a_game_on_another_gpu_never_gets_ready() {
    let ours = overlay_gpu::adapter(OURS).and_then(|gpu| overlay_gpu::id_of(&gpu)).expect("a GPU");
    let heard = |adapter| {
        let ((events, seen), (answer, _loaded)) = (unbounded(), channel());
        let mut tell = teller(1, events, answer);
        tell(Event::Frame { size: (8, 4), adapter });
        drop(tell);
        futures::executor::block_on(seen.collect::<Vec<_>>())
    };
    assert_eq!(heard(ours ^ 1), [CanvasEvent::OtherGpu]);
    assert_eq!(heard(ours), [CanvasEvent::Ready, CanvasEvent::Resized { width: 8, height: 4 }]);
}
