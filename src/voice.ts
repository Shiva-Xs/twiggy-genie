import { useRef, useState } from "react";

// Speech in and out through the browser. No audio is sent to Twiggy.
type Recognition = {
  lang: string;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onend: () => void;
  onerror: () => void;
};
const SpeechRecognition = (window as unknown as Record<string, (new () => Recognition) | undefined>)[
  "SpeechRecognition" in window ? "SpeechRecognition" : "webkitSpeechRecognition"
];

export function useVoice(onText: (text: string, final: boolean) => void) {
  const [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);

  const start = () => {
    if (!SpeechRecognition) return;
    window.speechSynthesis?.cancel();
    const recognition = new SpeechRecognition();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.onresult = ({ results }) => {
      const parts = Array.from(results);
      onText(parts.map((r) => r[0]!.transcript).join(""), parts.at(-1)!.isFinal);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    current.current = recognition;
    recognition.start();
    setListening(true);
  };
  return { supported: Boolean(SpeechRecognition), listening, toggle: () => (listening ? current.current?.stop() : start()) };
}

export function speak(text: string) {
  const utterance = new SpeechSynthesisUtterance(text.replaceAll("₹", "rupees "));
  utterance.lang = "en-IN";
  window.speechSynthesis?.speak(utterance);
}
