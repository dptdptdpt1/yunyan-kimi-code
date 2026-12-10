export default async function runPresentation(moduleUrl, channel) {
  const notify = (state) => parent.postMessage({ channel, ...state }, '*');
  let viewer;
  let busy = false;
  const preventNavigation = (event) => {
    const target = event.target;
    if (event.type === 'submit' || target?.closest?.('a,area,form')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  document.addEventListener('click', preventNavigation, true);
  document.addEventListener('auxclick', preventNavigation, true);
  document.addEventListener('submit', preventNavigation, true);
  try {
    const engine = await import(moduleUrl);
    const handleMessage = async event => {
      if (event.source !== parent || event.data?.channel !== channel || busy) return;
      busy = true;
      try {
        const command = event.data;
        if (command.action === 'open') {
          viewer?.destroy();
          viewer = new engine.PptxViewer(document.getElementById('slides'), {
            externalMedia: 'block', pdfjs: false, fitMode: 'contain', zoomPercent: command.zoom,
            zipLimits: engine.RECOMMENDED_ZIP_LIMITS, lazyMedia: true, lazySlides: true,
            onSlideChange: index => notify({ type: 'page', index }),
            onSlideError: (_index, error) => notify({ type: 'error', error: String(error) }),
            onNodeError: (_id, error) => notify({ type: 'warning', error: String(error) }),
          });
          await viewer.open(command.bytes, { renderMode: 'slide' });
          if (!viewer.slideCount) throw new Error(command.emptyMessage);
          if (command.index > 0) await viewer.goToSlide(Math.min(command.index, viewer.slideCount - 1));
        } else if (command.action === 'page') {
          await viewer?.goToSlide(command.index);
        } else if (command.action === 'zoom') {
          await viewer?.setZoom(command.zoom);
        }
        notify({ type: 'complete', index: viewer?.currentSlideIndex, count: viewer?.slideCount });
      } catch (error) {
        notify({ type: 'error', error: error instanceof Error ? error.message : String(error) });
      } finally {
        busy = false;
        notify({ type: 'idle' });
      }
    };
    window.addEventListener('message', event => { void handleMessage(event); });
    notify({ type: 'ready' });
  } catch (error) {
    notify({ type: 'error', error: error instanceof Error ? error.message : String(error) });
  }
}
