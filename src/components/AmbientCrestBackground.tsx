import React from 'react';
import { SCHOOL_LOGO_URL } from '../services/logoAsset';
import { ThemeMood } from '../types';

interface AmbientCrestBackgroundProps {
  contained?: boolean;
  mood?: ThemeMood;
}

/**
 * Full-viewport / contained theme backdrop supporting 3 distinct visual moods:
 * - 'icon': High-clarity full-color Icon Dreams crest with warm ivory-gold luminescence (Desktop + sticky Mobile)
 * - 'night': Premium obsidian-midnight studio surface with emerald/gold blooms and subtle glowing crest
 * - 'classic': Clean, crisp traditional academic slate-white sheet without crest watermark
 */
export const AmbientCrestBackground: React.FC<AmbientCrestBackgroundProps> = ({
  contained = false,
  mood = 'icon',
}) => {
  // On mobile devices (<768px), contained fills the full fixed viewport; on desktop preview (md+), it stays fixed inside the centered 430px phone frame.
  const positionClass = contained
    ? 'fixed inset-0 md:inset-y-4 md:left-1/2 md:-translate-x-1/2 md:w-full md:max-w-[430px] md:rounded-[2rem]'
    : 'fixed inset-0';

  if (mood === 'classic') {
    return (
      <div
        aria-hidden="true"
        className={`no-print ${positionClass} z-0 pointer-events-none select-none overflow-hidden`}
      >
        <div className="absolute inset-0 bg-[linear-gradient(155deg,#f8fafc_0%,#f1f5f9_55%,#e8eef5_100%)] transition-colors duration-300" />
        <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-slate-300/70 to-transparent" />
      </div>
    );
  }

  const isNight = mood === 'night';
  const isIcon = mood === 'icon';

  return (
    <div
      aria-hidden="true"
      className={`no-print ${positionClass} z-0 pointer-events-none select-none overflow-hidden`}
    >
      {/* Base Surface Canvas */}
      <div
        className={`absolute inset-0 transition-colors duration-300 ${
          isNight
            ? 'bg-[linear-gradient(155deg,#040810_0%,#09121e_50%,#050a12_100%)]'
            : 'bg-[linear-gradient(155deg,#fdfbf4_0%,#f6f0e0_52%,#ede3cc_100%)]'
        }`}
      />

      {/* Atmospheric Emerald & Champagne Gold Radial Blooms */}
      <div
        className={`absolute -top-36 -left-32 w-[560px] h-[560px] rounded-full ${
          isNight
            ? 'bg-[radial-gradient(circle,rgba(16,185,129,0.18)_0%,rgba(16,185,129,0.045)_48%,transparent_72%)]'
            : 'bg-[radial-gradient(circle,rgba(20,83,67,0.13)_0%,rgba(20,83,67,0.035)_48%,transparent_72%)]'
        }`}
      />
      <div
        className={`absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/3 w-[760px] h-[760px] rounded-full ${
          isNight
            ? 'bg-[radial-gradient(circle,rgba(229,185,92,0.10)_0%,rgba(16,185,129,0.045)_44%,transparent_70%)]'
            : 'bg-[radial-gradient(circle,rgba(212,160,52,0.14)_0%,rgba(255,255,255,0.22)_46%,transparent_70%)]'
        }`}
      />
      <div
        className={`absolute -bottom-44 -right-32 w-[620px] h-[620px] rounded-full ${
          isNight
            ? 'bg-[radial-gradient(circle,rgba(212,160,52,0.13)_0%,rgba(13,148,136,0.05)_48%,transparent_74%)]'
            : 'bg-[radial-gradient(circle,rgba(200,146,38,0.13)_0%,rgba(20,83,67,0.04)_50%,transparent_74%)]'
        }`}
      />

      {/* Subtle Architectural Micro-Dot Matrix */}
      <div
        className={`absolute inset-0 ${isNight ? 'opacity-45' : 'opacity-55'}`}
        style={{
          backgroundImage: isNight
            ? 'radial-gradient(rgba(52, 211, 153, 0.09) 1px, transparent 1px)'
            : 'radial-gradient(rgba(20, 83, 67, 0.085) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Soft Luminous Crest Backing Halo in Icon Mode for Extra Clarity */}
      {isIcon && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div
            className="rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.68)_0%,rgba(255,252,240,0.25)_55%,transparent_76%)]"
            style={{
              width: contained ? 'min(88vw, 370px)' : 'min(74vw, 680px)',
              aspectRatio: '1 / 1',
            }}
          />
        </div>
      )}

      {/* Primary Centered Crest Watermark (Viewport-fixed in both Desktop & Mobile views) */}
      <div className="absolute inset-0 flex items-center justify-center p-4 sm:p-6">
        <div
          className="relative flex items-center justify-center"
          style={{
            width: contained ? 'min(82vw, 340px)' : 'min(82vw, 640px)',
            aspectRatio: '1 / 1',
            WebkitMaskImage: isIcon
              ? 'radial-gradient(circle at center, rgba(0,0,0,1) 66%, rgba(0,0,0,0.82) 82%, transparent 98%)'
              : 'radial-gradient(circle at center, rgba(0,0,0,1) 46%, rgba(0,0,0,0.68) 68%, transparent 86%)',
            maskImage: isIcon
              ? 'radial-gradient(circle at center, rgba(0,0,0,1) 66%, rgba(0,0,0,0.82) 82%, transparent 98%)'
              : 'radial-gradient(circle at center, rgba(0,0,0,1) 46%, rgba(0,0,0,0.68) 68%, transparent 86%)',
          }}
        >
          <img
            src={SCHOOL_LOGO_URL}
            alt=""
            decoding="async"
            className={`w-full h-full object-contain transition-all duration-300 ${
              isNight
                ? 'opacity-[0.16] mix-blend-screen [filter:invert(1)_hue-rotate(180deg)_saturate(1.32)_contrast(1.08)]'
                : contained
                ? 'opacity-[0.42] mix-blend-multiply [filter:contrast(1.10)_saturate(1.16)]'
                : 'opacity-[0.38] mix-blend-multiply [filter:contrast(1.08)_saturate(1.14)]'
            }`}
          />
        </div>
      </div>

      {/* Secondary Corner Crest Echo (Desktop Wide Viewports Only) */}
      {!contained && (
        <div
          className="hidden xl:block absolute -bottom-24 -right-24 w-[380px] aspect-square"
          style={{
            WebkitMaskImage:
              'radial-gradient(circle at center, rgba(0,0,0,0.88) 38%, transparent 78%)',
            maskImage:
              'radial-gradient(circle at center, rgba(0,0,0,0.88) 38%, transparent 78%)',
          }}
        >
          <img
            src={SCHOOL_LOGO_URL}
            alt=""
            decoding="async"
            className={`w-full h-full object-contain ${
              isNight
                ? 'opacity-[0.07] mix-blend-screen [filter:invert(1)_hue-rotate(180deg)_saturate(1.22)]'
                : 'opacity-[0.14] mix-blend-multiply [filter:contrast(1.06)_saturate(1.1)]'
            }`}
          />
        </div>
      )}

      {/* Fine Top Institutional Hairline Accent */}
      <div
        className={`absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent to-transparent ${
          isNight ? 'via-emerald-400/25' : 'via-[#145343]/30'
        }`}
      />
    </div>
  );
};
