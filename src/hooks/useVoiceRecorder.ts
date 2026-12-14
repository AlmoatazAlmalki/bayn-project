import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_RECORDING_SECONDS, transcribeAudio } from "@/lib/api/voice";
import { ApiError } from "@/lib/api/client";

export type VoiceState = "idle" | "requesting" | "recording" | "transcribing" | "error";

const SPEECH_RMS = 0.03;
const SILENCE_MS = 2000;

export function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError")
    return "تم رفض إذن الميكروفون. اسمح للموقع باستخدام الميكروفون من إعدادات المتصفح ثم أعد المحاولة.";
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError")
    return "لم يُعثر على ميكروفون متصل بالجهاز.";
  if (name === "NotReadableError" || name === "TrackStartError")
    return "الميكروفون مستخدم حالياً من تطبيق آخر.";
  return "تعذّر الوصول إلى الميكروفون.";
}

export function voiceSupport(): string | null {
  if (typeof window === "undefined") return "غير مدعوم";
  if (!window.isSecureContext) return "التسجيل الصوتي يتطلب اتصالاً آمناً (HTTPS).";
  if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === "undefined")
    return "متصفحك لا يدعم التسجيل الصوتي. جرّب أحدث إصدار من Chrome أو Edge أو Safari.";
  return null;
}

/**
 * Microphone → recording → server transcription. The recording stays in memory only
 * until it is transcribed, cancelled, or the component unmounts; it is never persisted.
 */
export function useVoiceRecorder(onText: (text: string) => void) {
  const [state, setState] = useState<VoiceState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [canRetry, setCanRetry] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef(0);
  const discardRef = useRef(false);
  const blobRef = useRef<Blob | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const releaseMic = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLevel(0);
  }, []);

  const transcribe = useCallback(async (blob: Blob) => {
    setState("transcribing");
    setError(null);
    setCanRetry(false);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const text = await transcribeAudio(blob, ctrl.signal);
      if (!text) {
        setError("لم يُتعرّف على كلام واضح. تحدّث بالقرب من الميكروفون وأعد المحاولة.");
        setState("error");
        blobRef.current = null;
        return;
      }
      blobRef.current = null;
      setState("idle");
      onTextRef.current(text);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setError(e instanceof ApiError ? e.message : "تعذّر تحويل الصوت إلى نص.");
      setCanRetry(true);
      setState("error");
    } finally {
      abortRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
  }, []);

  const start = useCallback(async () => {
    const unsupported = voiceSupport();
    if (unsupported) {
      setError(unsupported);
      setState("error");
      return;
    }
    setError(null);
    setCanRetry(false);
    blobRef.current = null;
    setState("requesting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setError(micErrorMessage(e));
      setState("error");
      return;
    }
    streamRef.current = stream;
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) =>
      (window.MediaRecorder as unknown as { isTypeSupported?: (m: string) => boolean }).isTypeSupported?.(m),
    );
    let rec: MediaRecorder;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch {
      releaseMic();
      setError("تعذّر بدء التسجيل على هذا المتصفح.");
      setState("error");
      return;
    }
    recRef.current = rec;
    chunksRef.current = [];
    discardRef.current = false;
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
    };
    rec.onstop = () => {
      const duration = (Date.now() - startedAtRef.current) / 1000;
      releaseMic();
      recRef.current = null;
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
      chunksRef.current = [];
      if (discardRef.current) {
        setState("idle");
        return;
      }
      if (blob.size < 1500 || duration < 0.6) {
        setError("التسجيل قصير جداً. اضغط على الميكروفون وتحدّث ثم اضغط إيقاف.");
        setState("error");
        return;
      }
      blobRef.current = blob;
      void transcribe(blob);
    };

    startedAtRef.current = Date.now();
    setElapsed(0);
    rec.start(250);
    setState("recording");
    timerRef.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAtRef.current) / 1000);
      setElapsed(s);
      if (s >= MAX_RECORDING_SECONDS) stop();
    }, 250);

    // level meter + auto-stop after speech followed by silence
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      let spoke = false;
      let silentSince: number | null = null;
      const tick = () => {
        if (recRef.current?.state !== "recording") return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        setLevel(Math.min(1, rms * 8));
        const now = Date.now();
        if (rms >= SPEECH_RMS) {
          spoke = true;
          silentSince = null;
        } else if (spoke) {
          silentSince ??= now;
          if (now - silentSince > SILENCE_MS) {
            stop();
            return;
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      /* level meter is optional */
    }
  }, [releaseMic, stop, transcribe]);

  /** Discards the recording (or aborts transcription) and releases the microphone. */
  const cancel = useCallback(() => {
    discardRef.current = true;
    abortRef.current?.abort();
    const rec = recRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    else releaseMic();
    blobRef.current = null;
    setCanRetry(false);
    setError(null);
    setState("idle");
  }, [releaseMic]);

  const retry = useCallback(() => {
    if (blobRef.current) void transcribe(blobRef.current);
  }, [transcribe]);

  const dismissError = useCallback(() => {
    setError(null);
    setCanRetry(false);
    blobRef.current = null;
    setState("idle");
  }, []);

  // Leaving the screen (unmount) or hiding the tab stops the microphone.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && recRef.current) cancel();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      discardRef.current = true;
      abortRef.current?.abort();
      if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
      releaseMic();
      blobRef.current = null;
    };
  }, [cancel, releaseMic]);

  return { state, error, elapsed, level, canRetry, start, stop, cancel, retry, dismissError };
}
