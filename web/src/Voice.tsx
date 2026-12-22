// Voice input with the browser's built-in speech recognition (Web Speech API): no API key, no cost, no audio leaves
// the browser through our server. English (India) or Hindi. Interim words stream into the box; the final phrase is sent.
// Hidden where unsupported (e.g. Firefox). Ordering still needs a typed or spoken "yes" to a preview, so a misheard
// phrase can at worst start a search.
import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";

type Rec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void;
  onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };
const Recognition: (new () => Rec) | undefined = (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;

export function VoiceButton({ onText, onFinal, disabled }: { onText: (t: string) => void; onFinal: (t: string) => void; disabled?: boolean }) {
  const [on, setOn] = useState(false);
  const [lang, setLang] = useState<"en-IN" | "hi-IN">(() => (localStorage.getItem("genie.voice") as "hi-IN") ?? "en-IN");
  const rec = useRef<Rec | null>(null);
  useEffect(() => () => rec.current?.stop(), []);
  if (!Recognition) return null;

  function toggle() {
    if (on) { rec.current?.stop(); return; }
    const r = new Recognition!();
    r.lang = lang; r.interimResults = true; r.continuous = false;
    let finalText = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) (e.results[i].isFinal ? (finalText += e.results[i][0].transcript) : (interim += e.results[i][0].transcript));
      onText((finalText + interim).trim());
    };
    r.onend = () => { setOn(false); if (finalText.trim()) onFinal(finalText.trim()); };
    r.onerror = () => setOn(false);
    rec.current = r; r.start(); setOn(true);
  }
  const switchLang = () => { const l = lang === "en-IN" ? "hi-IN" : "en-IN"; setLang(l); localStorage.setItem("genie.voice", l); };

  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={switchLang} disabled={on} title="Voice language" aria-label={`Voice language: ${lang === "en-IN" ? "English" : "Hindi"}`}
        className="h-10 px-2 rounded-xl text-[11px] font-mono text-muted hover:text-cream disabled:opacity-40 cursor-pointer">{lang === "en-IN" ? "EN" : "हिं"}</button>
      <button type="button" onClick={toggle} disabled={disabled} aria-pressed={on} aria-label={on ? "Stop listening" : "Speak to Genie"}
        className={`relative size-10 grid place-items-center rounded-xl cursor-pointer disabled:opacity-30 ${on ? "bg-chili text-cream" : "bg-ash text-cream hover:bg-ash/70"}`}>
        {on && <span className="absolute inset-0 rounded-xl animate-ping bg-chili/40" aria-hidden />}
        {on ? <MicOff size={16} className="relative" /> : <Mic size={16} />}
      </button>
    </div>
  );
}
