import { memo, useId } from "react";
import { cn } from "@/components/lib/utils.js";
import appLogoUrl from "@/assets/aibuddy-icon.png";

export function AIbuddyAboutLogo({ className }: { className?: string }) {
  return (
    <img
      src={appLogoUrl}
      width="256"
      height="256"
      alt=""
      className={cn("shrink-0 object-contain", className)}
      aria-hidden="true"
      draggable={false}
    />
  );
}

export function AIbuddyWordmarkLogo({ className }: { className?: string }) {
  return (
    <span className={cn("shrink-0 text-ui-xl font-semibold tracking-tight", className)}>
      AIbuddy
    </span>
  );
}

// 头像和开场共享同一张脸。虚拟列表中反复挂载的小头像不创建渐变或播放动画。
export const BuddyAvatar = memo(function BuddyAvatar({ welcome = false }: { welcome?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg
      aria-hidden="true"
      viewBox={welcome ? "0 0 150 108" : "23 0 104 96"}
      className={welcome ? "w-32 shrink-0" : "size-7 shrink-0"}
      strokeLinecap="round"
      fill="none"
    >
      {welcome ? (
        <>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2=".25" y2="1">
              <stop stopColor="#e1fff8" />
              <stop offset=".65" stopColor="#7aefda" />
              <stop offset="1" stopColor="#38c3ae" />
            </linearGradient>
          </defs>
          <ellipse cx="75" cy="99" rx="28" ry="3" className="fill-buddy/15" />
          <path d="M14 43q1-10 9-11-8-1-9-11-1 10-9 11 8 1 9 11Z" fill="#45ccaf" />
          <path d="M128 27q1-8 8-9-7-1-8-9-1 8-8 9 7 1 8 9Z" fill="#ff9c63" />
          <circle cx="137" cy="48" r="3" fill="#70e5cf" />
          <circle cx="28" cy="79" r="2.5" fill="#ffa887" />
        </>
      ) : null}
      <g transform={welcome ? "rotate(-7 75 55)" : undefined}>
        <path d="M75 24 70 10" stroke="#247469" strokeWidth="5" />
        <circle cx="69" cy="10" r="7" fill="#ff806b" />
        <circle cx="67" cy="8" r="2.5" fill="#ffe7c8" />
        <rect x="25" y="44" width="100" height="27" rx="10" fill="#3bc2ab" />
        <rect
          x="33"
          y="20"
          width="84"
          height="68"
          rx="30"
          fill={welcome ? "url(#" + id + ")" : "#70edd1"}
        />
        <path d="M46 34Q51 25 65 25" stroke="white" strokeWidth="4" opacity=".83" />
        <rect x="41" y="34" width="68" height="45" rx="21" fill="#113036" />
        <path d="M47 48Q51 38 65 38H80" stroke="#285058" strokeWidth="3" />
        <path d="M59 50v8m32-8v8" stroke="#acffef" strokeWidth="8" />
        <path d="M69 62Q75 70 81 62" stroke="#8fefdd" strokeWidth="3.5" />
        {welcome ? <path d="M52 63h4m38 0h4" stroke="#ff9a87" strokeWidth="3.5" /> : null}
      </g>
    </svg>
  );
});
