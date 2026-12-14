export function startDictation(Recognition, { onText, onError, onEnd }) {
  const recognizer = new Recognition();
  let active = true;
  recognizer.lang = 'ru-RU';
  recognizer.interimResults = false;
  recognizer.onresult = (event) => {
    if (active) onText(Array.from(event.results, (result) => result[0].transcript.trim()).join(' '));
  };
  recognizer.onerror = (event) => {
    if (!active) return;
    active = false;
    onError(event.error);
  };
  recognizer.onend = () => {
    if (!active) return;
    active = false;
    onEnd();
  };
  recognizer.start();
  return () => {
    if (!active) return;
    active = false;
    recognizer.abort();
  };
}
