import { useRef, useState, type ReactNode } from 'react';
import { Ban, CheckCircle2 } from 'lucide-react';

interface SwipeableClipCardProps {
  children: ReactNode;
  canApprove: boolean;
  canReject: boolean;
  approveLabel: string;
  rejectLabel: string;
  isRtl?: boolean;
  onApprove: () => void;
  onReject: () => void;
  disabled?: boolean;
}

const SWIPE_THRESHOLD = 88;
const MAX_OFFSET = 128;

export function SwipeableClipCard({
  children,
  canApprove,
  canReject,
  approveLabel,
  rejectLabel,
  isRtl = false,
  onApprove,
  onReject,
  disabled = false,
}: SwipeableClipCardProps) {
  const startXRef = useRef<number | null>(null);
  const startYRef = useRef<number | null>(null);
  const axisRef = useRef<'none' | 'x' | 'y'>('none');
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  function resetSwipe() {
    startXRef.current = null;
    startYRef.current = null;
    axisRef.current = 'none';
    setDragging(false);
    setOffsetX(0);
  }

  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (disabled || (!canApprove && !canReject)) return;
    const touch = e.touches[0];
    if (!touch) return;
    startXRef.current = touch.clientX;
    startYRef.current = touch.clientY;
    axisRef.current = 'none';
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (disabled || startXRef.current === null || startYRef.current === null) return;
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - startXRef.current;
    const dy = touch.clientY - startYRef.current;

    if (axisRef.current === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      axisRef.current = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
      if (axisRef.current === 'x') setDragging(true);
    }

    if (axisRef.current !== 'x') return;

    // Respect allowed swipe directions (right=approve, left=reject in LTR; intuitive physical direction)
    if (dx > 0 && !canApprove) {
      setOffsetX(0);
      return;
    }
    if (dx < 0 && !canReject) {
      setOffsetX(0);
      return;
    }
    const clamped = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, dx));
    setOffsetX(clamped);
  }

  function handleTouchEnd() {
    if (axisRef.current !== 'x') {
      resetSwipe();
      return;
    }
    const finalOffset = offsetX;
    resetSwipe();
    if (finalOffset >= SWIPE_THRESHOLD && canApprove) {
      onApprove();
    } else if (finalOffset <= -SWIPE_THRESHOLD && canReject) {
      onReject();
    }
  }

  const revealApprove = offsetX > 10 && canApprove;
  const revealReject = offsetX < -10 && canReject;
  const triggered = Math.abs(offsetX) >= SWIPE_THRESHOLD;

  return (
    <div
      className="relative overflow-hidden touch-pan-y"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={resetSwipe}
    >
      {/* Background Action Peek */}
      {(revealApprove || revealReject) && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center px-5 transition-colors ${
            revealApprove
              ? triggered
                ? 'bg-emerald-600 text-white'
                : 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300'
              : triggered
                ? 'bg-red-600 text-white'
                : 'bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300'
          } ${revealApprove ? 'justify-start' : 'justify-end'}`}
          dir={isRtl ? 'rtl' : 'ltr'}
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-bold">
            {revealApprove ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{approveLabel}</span>
              </>
            ) : (
              <>
                <span>{rejectLabel}</span>
                <Ban className="w-4 h-4 shrink-0" />
              </>
            )}
          </div>
        </div>
      )}

      {/* Sliding foreground card */}
      <div
        className={`relative bg-white dark:bg-[#15171A] ${
          dragging ? '' : 'transition-transform duration-200 ease-out'
        }`}
        style={offsetX !== 0 ? { transform: `translate3d(${offsetX}px, 0, 0)` } : undefined}
      >
        {children}
      </div>
    </div>
  );
}
