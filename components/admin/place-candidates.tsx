"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  measureCandidatesAction,
  saveCandidatesAction,
  type MeasureCandidatesState,
  type SaveCandidatesState,
} from "@/lib/admin/place-bulk-actions";

/**
 * Verify many places at once: measure every unpriced map position by road,
 * look down the list, save the ones that are right.
 */
export function PlaceCandidates({ waiting }: { waiting: number }) {
  const [measured, measure, measuring] = React.useActionState<MeasureCandidatesState, FormData>(measureCandidatesAction, null);
  const [saved, save, saving] = React.useActionState<SaveCandidatesState, FormData>(saveCandidatesAction, null);
  const rows = measured?.ok ? measured.rows : [];

  return (
    <section className="bg-card rounded-xl border p-4">
      <h2 className="text-sm font-semibold">Add many places at once</h2>
      <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-snug">
        {waiting} {waiting === 1 ? "lodge has" : "lodges have"} a real position from a GPS-referenced
        road map and no price yet. Measure the drive to each from its nearest town, check the list,
        and save the ones that look right. Nothing is saved until you press Save.
      </p>
      <form action={measure} className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={measuring || waiting === 0} className="press">
          {measuring ? "Measuring the drives…" : "Measure all of them"}
        </Button>
        {measured && !measured.ok && <p role="status" className="text-destructive text-sm">{measured.message}</p>}
        {measured?.ok && rows.length === 0 && <p role="status" className="text-muted-foreground text-sm">Nothing left to measure.</p>}
      </form>

      {saved && (
        <p role="status" className={`mt-3 text-sm ${saved.ok ? "" : "text-destructive"}`}>
          {saved.message}
        </p>
      )}

      {rows.length > 0 && !saved?.ok && (
        <form action={save} className="mt-4">
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-muted/50 text-xs">
                <tr>
                  <th className="p-2 font-medium">Save</th>
                  <th className="p-2 font-medium">Place</th>
                  <th className="p-2 font-medium">Access road from</th>
                  <th className="p-2 font-medium">By road</th>
                  <th className="p-2 font-medium">Straight line</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.slug} className="border-t align-top">
                    <td className="p-2">
                      <input
                        type="checkbox"
                        name="slug"
                        value={row.slug}
                        defaultChecked={row.looksRight}
                        disabled={row.measuredKm === null}
                        aria-label={`Save ${row.name}`}
                        className="size-4"
                      />
                      {row.measuredKm !== null && <input type="hidden" name={`km:${row.slug}`} value={row.measuredKm} />}
                    </td>
                    <td className="p-2">
                      <a
                        href={`https://www.google.com/maps?q=${row.lat},${row.lng}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        {row.name}
                      </a>
                    </td>
                    <td className="p-2">{row.anchorName}</td>
                    <td className="p-2 tabular-nums">
                      {row.measuredKm === null ? (
                        <span className="text-muted-foreground">no road found</span>
                      ) : (
                        <>
                          {row.measuredKm} km
                          {row.measuredMin !== null && <span className="text-muted-foreground"> · {row.measuredMin} min</span>}
                          {!row.looksRight && (
                            <span className="text-destructive block text-xs">Much longer than the straight line. Check the pin.</span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">{row.straightKm} km</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted-foreground mt-2 text-xs leading-snug">
            Ticked rows are the ones whose drive agrees with the straight line. Tap a name to see the pin on
            Google Maps. Each is saved with a gravel access road and no minimum fare; change either in the
            table below afterwards.
          </p>
          <Button type="submit" disabled={saving} className="press mt-3">
            {saving ? "Saving…" : "Save the ticked places"}
          </Button>
        </form>
      )}
    </section>
  );
}
