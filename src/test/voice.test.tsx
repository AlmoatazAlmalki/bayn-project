import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("@/lib/api/voice", () => ({
  MAX_RECORDING_SECONDS: 120,
  transcribeAudio: vi.fn(),
}));

import { transcribeAudio } from "@/lib/api/voice";
import { ApiError } from "@/lib/api/client";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";

class FakeRecorder {
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: unknown) {}
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(4000)], { type: "audio/webm" }) });
    this.onstop?.();
  }
}

const track = { stop: vi.fn() };
const stream = { getTracks: () => [track] };

beforeEach(() => {
  track.stop.mockClear();
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    configurable: true,
  });
});

afterEach(() => vi.useRealTimers());

describe("useVoiceRecorder", () => {
  it("explains a denied microphone permission", async () => {
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotAllowedError" }));
    const { result } = renderHook(() => useVoiceRecorder(() => {}));
    await act(() => result.current.start());
    expect(result.current.state).toBe("error");
    expect(result.current.error).toContain("رفض إذن الميكروفون");
  });

  it("reports a missing microphone", async () => {
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NotFoundError" }));
    const { result } = renderHook(() => useVoiceRecorder(() => {}));
    await act(() => result.current.start());
    expect(result.current.error).toContain("لم يُعثر على ميكروفون");
  });

  it("reports an unsupported browser", async () => {
    (window as unknown as { MediaRecorder: unknown }).MediaRecorder = undefined;
    const { result } = renderHook(() => useVoiceRecorder(() => {}));
    await act(() => result.current.start());
    expect(result.current.error).toContain("لا يدعم التسجيل");
  });

  it("puts the transcript in the input and releases the microphone", async () => {
    vi.mocked(transcribeAudio).mockResolvedValueOnce("نص مفرّغ");
    const onText = vi.fn();
    const { result } = renderHook(() => useVoiceRecorder(onText));
    await act(() => result.current.start());
    expect(result.current.state).toBe("recording");
    await new Promise((r) => setTimeout(r, 700));
    await act(async () => {
      result.current.stop();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(onText).toHaveBeenCalledWith("نص مفرّغ"));
    expect(track.stop).toHaveBeenCalled();
    expect(result.current.state).toBe("idle");
  });

  it("keeps the audio in memory for a retry when the service fails, and drops it on cancel", async () => {
    vi.mocked(transcribeAudio).mockRejectedValueOnce(new ApiError("خدمة التحويل معطلة", "stt_failed", 502)).mockResolvedValueOnce("نجح بعد الإعادة");
    const onText = vi.fn();
    const { result } = renderHook(() => useVoiceRecorder(onText));
    await act(() => result.current.start());
    await new Promise((r) => setTimeout(r, 700));
    await act(async () => result.current.stop());
    await vi.waitFor(() => expect(result.current.state).toBe("error"));
    expect(result.current.error).toBe("خدمة التحويل معطلة");
    expect(result.current.canRetry).toBe(true);
    await act(async () => result.current.retry());
    await vi.waitFor(() => expect(onText).toHaveBeenCalledWith("نجح بعد الإعادة"));
  });

  it("cancel discards the recording without transcribing", async () => {
    vi.mocked(transcribeAudio).mockClear();
    const { result } = renderHook(() => useVoiceRecorder(() => {}));
    await act(() => result.current.start());
    act(() => result.current.cancel());
    expect(result.current.state).toBe("idle");
    expect(transcribeAudio).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalled();
  });

  it("stops the microphone when the component unmounts", async () => {
    const { result, unmount } = renderHook(() => useVoiceRecorder(() => {}));
    await act(() => result.current.start());
    unmount();
    expect(track.stop).toHaveBeenCalled();
  });
});
