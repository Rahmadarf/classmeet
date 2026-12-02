"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { bidProblem, formatPercent, payoutFor, percentTable, type JudiConfig } from "@/lib/judi/view";
import { formatRupiah } from "@/lib/money";

export type BidTeam = { requestId: string; teamId: string; name: string; cash: number };

/**
 * Lembar bid (di atas layar Remember Card): nama tim, SALDO tim saat QR terbaca (agar tim melihatnya dan menentukan bid),
 * kolom bid, dan pratinjau hasil menurut jumlah benar untuk bid itu. "Ikutkan" memotong saldo tim seketika (lobi
 * masih bisa dibatalkan lewat "Keluarkan"). Batas bid dan saldo hanya pesan lebih cepat; database yang memutuskan.
 */
export function JudiBidSheet({
  team,
  config,
  busy,
  error,
  onJoin,
  onCancel,
}: {
  team: BidTeam | null;
  config: Pick<JudiConfig, "targetBenar" | "stepBps" | "maxBps" | "minBid" | "maxBid">;
  busy: boolean;
  error: string | null;
  onJoin: (team: BidTeam, amount: number) => void;
  onCancel: () => void;
}) {
  return (
    <Sheet open={team !== null} onOpenChange={(o) => !o && !busy && onCancel()}>
      <SheetContent side="bottom" aria-describedby={undefined}>
        {team ? (
          <Form key={team.requestId} team={team} config={config} busy={busy} error={error} onJoin={onJoin} onCancel={onCancel} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Form({
  team,
  config,
  busy,
  error,
  onJoin,
  onCancel,
}: {
  team: BidTeam;
  config: Pick<JudiConfig, "targetBenar" | "stepBps" | "maxBps" | "minBid" | "maxBid">;
  busy: boolean;
  error: string | null;
  onJoin: (team: BidTeam, amount: number) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const amount = text === "" ? null : Number(text);
  const problem = bidProblem(amount, team.cash, config);
  const valid = amount !== null && Number.isSafeInteger(amount) && amount >= 1 && problem === null;
  const rows = percentTable(config, 1);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) onJoin(team, amount);
      }}
      className="flex flex-col gap-4"
    >
      <div>
        <p className="text-brand-text text-[13px] font-semibold tracking-[0.12em] uppercase">Tim terbaca</p>
        <SheetTitle className="text-ink mt-1 text-[28px] leading-tight font-bold">{team.name}</SheetTitle>
        <SheetDescription className="sr-only">Tentukan bid untuk {team.name}, lalu ikutkan ke ronde.</SheetDescription>
      </div>

      <div className="rounded-panel bg-nav-active px-4 py-3">
        <p className="text-ink-muted text-[13px] font-medium">Saldo tim saat ini</p>
        <p className="money text-ink text-[28px] leading-tight font-bold">{formatRupiah(team.cash)}</p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="bid-judi" className="text-ink-muted text-lg font-medium">
          Bid
        </label>
        <input
          id="bid-judi"
          autoFocus
          inputMode="numeric"
          enterKeyHint="send"
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby="bid-judi-help"
          value={text}
          onChange={(e) => setText(e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, 12))}
          className="rounded-panel border-cyan-text bg-field text-ink tnum min-h-16 w-full border-2 px-5 text-[28px] font-bold"
        />
        <p id="bid-judi-help" className={problem ? "text-bad-text text-base font-semibold" : "text-ink-muted text-sm"}>
          {problem ?? `Batas bid ${formatRupiah(config.minBid)} sampai ${formatRupiah(config.maxBid)}.`}
        </p>
      </div>

      {valid ? (
        <div className="rounded-panel border-line border px-4 py-3">
          <p className="text-ink-muted text-[13px] font-medium">Uang kembali menurut jumlah benar</p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {rows.map((r) => (
              <li key={r.correct} className="flex items-baseline justify-between gap-3 text-base">
                <span className="text-ink">
                  {r.correct} benar
                  {r.breakEven ? <span className="text-ok-text ml-2 text-sm font-semibold">balik modal</span> : null}
                </span>
                <span className="money text-ink font-semibold">
                  {formatRupiah(payoutFor(amount, r.pctBps))}
                  <span className="text-ink-muted ml-2 text-sm font-medium">{formatPercent(r.pctBps)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-bad-text text-base font-semibold">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        <Button type="submit" size="lg" block disabled={!valid} loading={busy} className="min-h-14 text-[17px] font-bold">
          {valid ? `Ikutkan ${formatRupiah(amount)}` : "Ikutkan"}
        </Button>
        <Button type="button" variant="secondary" size="lg" block onClick={onCancel} disabled={busy} className="min-h-14">
          Batal
        </Button>
      </div>
    </form>
  );
}
