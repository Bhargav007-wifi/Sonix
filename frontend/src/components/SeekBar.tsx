import React, { useCallback, useRef, useState } from 'react';
import { formatTime } from '../utils/format';

interface SeekBarProps {
  currentTime: number;
  duration: number;
  onSeek: (seconds: number) => void;
  size?: 'compact' | 'large';
}

export const SeekBar: React.FC<SeekBarProps> = ({
  currentTime,
  duration,
  onSeek,
  size = 'compact',
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [draggingTime, setDraggingTime] = useState<number | null>(null);

  const safeDuration = duration > 0 ? duration : 1;
  const displayTime = draggingTime !== null ? draggingTime : currentTime;
  const progress = Math.max(0, Math.min(1, displayTime / safeDuration));

  const calcTimeFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * safeDuration;
    },
    [safeDuration]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = calcTimeFromClientX(e.clientX);
    setDraggingTime(next);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    e.stopPropagation();
    setDraggingTime(calcTimeFromClientX(e.clientX));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    e.stopPropagation();
    const finalTime = calcTimeFromClientX(e.clientX);
    setDraggingTime(null);
    onSeek(finalTime);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(Math.min(safeDuration, currentTime + 5));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(Math.max(0, currentTime - 5));
    }
  };

  if (size === 'large') {
    return (
      <div className="w-full select-none">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Seek audio position"
          aria-valuemin={0}
          aria-valuemax={Math.round(safeDuration)}
          aria-valuenow={Math.round(displayTime)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setDraggingTime(null)}
          onKeyDown={handleKeyDown}
          className="relative flex items-center min-h-[44px] cursor-pointer touch-none group focus-visible:outline-none"
        >
          <div className="relative w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
            <div
              className="absolute inset-y-0 left-0 w-full bg-rose-500 origin-left will-change-transform"
              style={{ transform: `scaleX(${progress})` }}
            />
          </div>
          <div
            className="absolute top-1/2 -left-2 h-4 w-4 rounded-full bg-white shadow-[0_0_12px_rgba(244,63,94,0.5)] pointer-events-none will-change-transform"
            style={{
              left: `${progress * 100}%`,
              transform: `translate(-50%, -50%) scale(${draggingTime !== null ? 1.25 : 1})`,
              transition: draggingTime !== null ? 'none' : 'transform 120ms ease-out',
            }}
          />
        </div>
        <div className="flex items-center justify-between -mt-1.5 text-xs font-mono tabular-nums text-zinc-400">
          <span>{formatTime(displayTime)}</span>
          <span>{formatTime(safeDuration)}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 w-full select-none">
      <span className="w-10 text-right text-[11px] font-mono tabular-nums text-zinc-400 shrink-0">
        {formatTime(displayTime)}
      </span>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek audio position"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(displayTime)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDraggingTime(null)}
        onKeyDown={handleKeyDown}
        className="relative flex-1 flex items-center h-6 cursor-pointer touch-none group focus-visible:outline-none"
      >
        <div className="relative w-full h-1 rounded-full bg-white/15 overflow-hidden group-hover:h-1.5 transition-[height] duration-150">
          <div
            className="absolute inset-y-0 left-0 w-full bg-rose-500 origin-left will-change-transform"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <div
          className="absolute top-1/2 h-3 w-3 rounded-full bg-white shadow pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150"
          style={{
            left: `${progress * 100}%`,
            transform: 'translate(-50%, -50%)',
            opacity: draggingTime !== null ? 1 : undefined,
          }}
        />
      </div>
      <span className="w-10 text-left text-[11px] font-mono tabular-nums text-zinc-400 shrink-0">
        {formatTime(safeDuration)}
      </span>
    </div>
  );
};
