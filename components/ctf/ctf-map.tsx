import { CheckCircle2, Lock } from "lucide-react";
import { orderedTargets } from "@/lib/ctf/shell";
import { layoutMap, type ChallengeItem, type CtfCategory, type TargetMap } from "@/lib/ctf/view";
import { cn } from "@/lib/utils";

const NODE_W = 232;
const NODE_H = 92;
const COL_GAP = 96;
const ROW_GAP = 20;
const PAD = 12;

const CODE: Record<CtfCategory, string> = {
  logic: "LOGIC",
  crypto: "CRYPTO",
  observation: "OBSERVE",
  algorithm: "ALGO",
  deduction: "DEDUCE",
  final: "FINAL",
};

const x = (col: number) => PAD + col * (NODE_W + COL_GAP);
const y = (row: number) => PAD + row * (NODE_H + ROW_GAP);

/**
 * Peta target: soal berantai digambar sebagai simpul dan panah (kiri ke kanan, akar di kiri). Hanya pelengkap visual: perintah `targets`
 * tetap jalur utama (dan satu-satunya yang memuat soal tanpa rantai). Tiap simpul memuat nomor target (dibuka dengan `open <no>`); panah
 * hanya hiasan (aria-hidden) dan hubungan prasyarat dibacakan lewat teks "Butuh: ..." di tiap simpul.
 */
export function CtfMap({ items, map = layoutMap(items) }: { items: ChallengeItem[]; map?: TargetMap }) {
  if (map.nodes.length === 0) {
    return <p className="text-ink-muted text-lg">Belum ada soal berantai. Semua challenge ada di perintah targets.</p>;
  }
  const width = x(map.cols - 1) + NODE_W + PAD;
  const height = y(map.rows - 1) + NODE_H + PAD;
  const pos = new Map(map.nodes.map((n) => [n.id, n]));
  const numbers = new Map(orderedTargets(items).map((c, i) => [c.id, i + 1]));

  return (
    <div>
      <div className="border-line bg-field rounded-panel overflow-x-auto border" tabIndex={0} role="group" aria-label="Peta target, gulir ke samping">
        <div className="relative" style={{ width, height }}>
          <svg aria-hidden width={width} height={height} className="absolute inset-0">
            {map.edges.map((e) => {
              const a = pos.get(e.from);
              const b = pos.get(e.to);
              if (!a || !b) return null;
              const x1 = x(a.col) + NODE_W;
              const y1 = y(a.row) + NODE_H / 2;
              const x2 = x(b.col);
              const y2 = y(b.row) + NODE_H / 2;
              const mid = (x1 + x2) / 2;
              const done = a.item.status === "solved";
              return (
                <path
                  key={`${e.from}-${e.to}`}
                  d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                  fill="none"
                  strokeWidth={2}
                  strokeDasharray={done ? undefined : "6 5"}
                  className={done ? "stroke-ok-text" : "stroke-line-strong"}
                />
              );
            })}
          </svg>
          {map.nodes.map((n) => (
            <MapNode key={n.id} item={n.item} number={numbers.get(n.id)} style={{ left: x(n.col), top: y(n.row), width: NODE_W, height: NODE_H }} />
          ))}
        </div>
      </div>
      {map.standalone.length > 0 ? (
        <p className="text-ink-muted mt-2 text-sm">{map.standalone.length} challenge lain tidak berantai; lihat dengan perintah targets.</p>
      ) : null}
    </div>
  );
}

function MapNode({ item, style, number }: { item: ChallengeItem; style: React.CSSProperties; number?: number }) {
  const locked = item.status === "locked";
  const solved = item.status === "solved";
  const waiting = item.requires.filter((r) => !r.solved).map((r) => r.title);
  const body = (
    <div
      className={cn(
        "rounded-control flex h-full flex-col justify-between border px-3 py-2",
        solved && "border-ok-text/50 bg-card",
        item.status === "available" && "border-brand-text bg-card",
        locked && "border-line bg-soft opacity-80",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-ink line-clamp-2 min-w-0 text-base leading-tight font-semibold">
          {number !== undefined ? <span className="text-brand-text tnum mr-1.5 font-mono">{number}</span> : null}
          {item.title}
        </p>
        {solved ? (
          <CheckCircle2 className="text-ok-text size-5 shrink-0" aria-label="Selesai" />
        ) : locked ? (
          <Lock className="text-ink-muted size-4 shrink-0" aria-label="Terkunci" />
        ) : null}
      </div>
      <p className="text-ink-muted tnum truncate font-mono text-xs">
        {CODE[item.category]} · {solved && item.pointsAwarded !== null ? `+${item.pointsAwarded}` : item.pointsNow} poin
        {locked && waiting.length > 0 ? ` · butuh: ${waiting.join(", ")}` : ""}
      </p>
    </div>
  );
  return (
    <div className="absolute" style={style}>
      {body}
    </div>
  );
}
