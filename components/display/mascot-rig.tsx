"use client";

import { animate, useReducedMotion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { MASCOT_CANVAS, MASCOT_PIVOTS } from "@/components/display/mascot-rig-data";
import { cssValue, POSE_TRACKS, type Joint, type MascotPose } from "@/lib/display/mascot-poses";
import { cn } from "@/lib/utils";

/**
 * Maskot beranimasi 2D (bone rigging) dari 7 layer WebP yang sama-ukuran (`public/mascot/`, dibangun `scripts/build-mascot.mts`).
 * Semua layer bertumpuk presisi (`absolute inset-0`), dan tiap sendi adalah pembungkus selebar kanvas dengan `transform-origin` dari
 * titik sambungan yang diukur di piksel asli (`mascot-rig-data.ts`), jadi memutar pembungkus memutar bagian itu di sendinya.
 *
 * Urutan tumpuk (belakang ke depan): jubah belakang, lengan kiri (bahu > siku), badan, lengan kanan (bahu > siku), kepala.
 * Hanya `transform` yang dianimasikan (komposit GPU). Gerakan memakai pose di `mascot-poses.ts`; ganti pose = peralihan halus ke
 * awal siklus pose baru, lalu siklus berulang. `prefers-reduced-motion`: hanya pose dasar, tanpa gerak berulang.
 */
const BASE = "/mascot";
const P = MASCOT_PIVOTS;
const origin = (p: { x: number; y: number }) => `${p.x}% ${p.y}%`;
const ORIGINS: Record<Joint, string> = {
  root: "50% 100%",
  cloak: origin(P.cloakTop),
  head: origin(P.neck),
  lShoulder: origin(P.leftShoulder),
  lElbow: origin(P.leftElbow),
  rShoulder: origin(P.rightShoulder),
  rElbow: origin(P.rightElbow),
};

const LAYER = "pointer-events-none absolute inset-0 h-full w-full max-w-none select-none";

function Layer({ name }: { name: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- layer rig tidak boleh dioptimasi ulang (ukuran dan tumpukan harus identik)
  return <img src={`${BASE}/${name}.webp`} alt="" aria-hidden draggable={false} className={LAYER} />;
}

/** Pembungkus satu sendi: menjalankan peralihan ke awal siklus lalu siklus berulang tiap jalur pose. */
function JointBox({
  id,
  pose,
  reduced,
  children,
}: {
  id: Joint;
  pose: MascotPose;
  reduced: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const tracks = POSE_TRACKS[pose][id] ?? [];
    const running: { stop: () => void }[] = [];
    let dead = false;

    const start: Record<string, number | string> = {};
    for (const t of tracks) start[t.prop] = cssValue(t.prop, t.values[0]);
    // 1) peralihan halus dari pose sebelumnya ke awal siklus; 2) siklus berulang (nilai pertama = nilai terakhir, tanpa lompatan)
    const settle = animate(el, start, { duration: reduced ? 0 : 0.8, ease: "easeInOut" });
    running.push(settle);
    if (!reduced) {
      settle.then(() => {
        if (dead) return;
        for (const t of tracks) {
          running.push(
            animate(
              el,
              { [t.prop]: t.values.map((v) => cssValue(t.prop, v)) },
              {
                duration: t.duration,
                times: t.times,
                ease: "easeInOut",
                repeat: Infinity,
                repeatDelay: t.repeatDelay ?? 0,
              },
            ),
          );
        }
      });
    }
    return () => {
      dead = true;
      for (const r of running) r.stop();
    };
  }, [id, pose, reduced]);

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0" style={{ transformOrigin: ORIGINS[id] }}>
      {children}
    </div>
  );
}

export function MascotRig({
  pose,
  className,
  label = "Maskot Classmeet",
}: {
  pose: MascotPose;
  className?: string;
  label?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const box = (id: Joint, children: ReactNode) => (
    <JointBox id={id} pose={pose} reduced={reduced}>
      {children}
    </JointBox>
  );
  return (
    <div
      role="img"
      aria-label={label}
      className={cn("pointer-events-none relative select-none", className)}
      style={{ aspectRatio: `${MASCOT_CANVAS.width} / ${MASCOT_CANVAS.height}` }}
    >
      {box(
        "root",
        <>
          {box("cloak", <Layer name="back-cloak" />)}
          {box(
            "lShoulder",
            <>
              <Layer name="bahu-kiri" />
              {box("lElbow", <Layer name="lengan-kiri" />)}
            </>,
          )}
          <Layer name="body" />
          {box(
            "rShoulder",
            <>
              <Layer name="bahu-kanan" />
              {box("rElbow", <Layer name="lengan-kanan" />)}
            </>,
          )}
          {box("head", <Layer name="ndas" />)}
        </>,
      )}
    </div>
  );
}
