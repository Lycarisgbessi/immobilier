"use client";

// ————— Tableau de données générique — en-tête fixe, tri, recherche, pagination —————
import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { EmptyState } from "./bits";

export interface Column<T> {
  key: string;
  label: string;
  align?: "left" | "right" | "center";
  width?: string;
  render?: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number | null;
  hideBelow?: "sm" | "md" | "lg";
  onClick?: (row: T) => void;
}

export function DataTable<T>({
  columns,
  rows,
  getId,
  searchable = false,
  searchPlaceholder = "Rechercher…",
  emptyTitle = "Aucun élément",
  emptyHint,
  emptyIcon,
  emptyAction,
  loading = false,
  onRowClick,
  toolbar,
  initialSort,
  pageSize = 12,
  skeletonRows = 6,
  footer,
}: {
  columns: Column<T>[];
  rows: T[];
  getId: (row: T, index: number) => string;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyHint?: string;
  emptyIcon?: React.ComponentType<{ className?: string }>;
  emptyAction?: React.ReactNode;
  loading?: boolean;
  onRowClick?: (row: T) => void;
  toolbar?: React.ReactNode;
  initialSort?: { key: string; dir: "asc" | "desc" };
  pageSize?: number;
  skeletonRows?: number;
  footer?: React.ReactNode;
}) {
  const [sortKey, setSortKey] = React.useState<string | null>(initialSort?.key ?? null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">(initialSort?.dir ?? "asc");
  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(0);

  const hideCls = (c: Column<T>) =>
    c.hideBelow === "sm"
      ? "hidden sm:table-cell"
      : c.hideBelow === "md"
        ? "hidden md:table-cell"
        : c.hideBelow === "lg"
          ? "hidden lg:table-cell"
          : "";

  const filtered = React.useMemo(() => {
    let out = rows;
    if (searchable && query.trim()) {
      const q = query.trim().toLowerCase();
      out = rows.filter((r) =>
        columns.some((c) => {
          const v = c.sortValue?.(r);
          if (v != null && String(v).toLowerCase().includes(q)) return true;
          if (c.render && typeof c.key === "string") {
            // recherche sur le rendu texte simple des colonnes affichées
            return false;
          }
          const raw = (r as Record<string, unknown>)[c.key];
          return raw != null && String(raw).toLowerCase().includes(q);
        })
      );
    }
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      if (col?.sortValue) {
        out = [...out].sort((a, b) => {
          const va = col.sortValue!(a);
          const vb = col.sortValue!(b);
          if (va == null && vb == null) return 0;
          if (va == null) return 1;
          if (vb == null) return -1;
          const cmp = typeof va === "number" && typeof vb === "number"
            ? va - vb
            : String(va).localeCompare(String(vb), "fr");
          return sortDir === "asc" ? cmp : -cmp;
        });
      }
    }
    return out;
  }, [rows, columns, query, sortKey, sortDir, searchable]);

  React.useEffect(() => setPage(0), [query, sortKey, sortDir, rows.length]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice(page * pageSize, (page + 1) * pageSize);

  const toggleSort = (col: Column<T>) => {
    if (!col.sortValue) return;
    if (sortKey === col.key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(col.key);
      setSortDir("asc");
    }
  };

  if (loading) {
    return (
      <div className="space-y-2.5">
        {Array.from({ length: skeletonRows }).map((_, i) => (
          <div
            key={i}
            className="lux-skeleton h-11 rounded-md bg-secondary"
            style={{ opacity: 1 - i * 0.08 }}
          />
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    return <EmptyState icon={emptyIcon} title={emptyTitle} hint={emptyHint} action={emptyAction} />;
  }

  return (
    <div className="space-y-3">
      {(searchable || toolbar) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {searchable && (
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="h-8 w-full rounded-md border border-input bg-background pl-8 pr-3 text-[13px] placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:outline-none"
                aria-label="Recherche dans le tableau"
              />
            </div>
          )}
          {toolbar && <div className="flex flex-wrap items-center gap-2">{toolbar}</div>}
        </div>
      )}
      <div className="overflow-x-auto rounded-[10px] border">
        <table className="w-full border-collapse text-[13px]">
          <thead className="sticky top-0 z-10">
            <tr className="border-b bg-secondary/70 backdrop-blur">
              {columns.map((col) => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={cn(
                    "px-3.5 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground",
                    col.align === "right" && "text-right",
                    col.align === "center" && "text-center",
                    hideCls(col),
                    col.sortValue && "cursor-pointer select-none hover:text-foreground"
                  )}
                  onClick={() => toggleSort(col)}
                  aria-sort={sortKey === col.key ? (sortDir === "asc" ? "ascending" : "descending") : undefined}
                >
                  <span className={cn("inline-flex items-center gap-1", col.align === "right" && "flex-row-reverse")}>
                    {col.label}
                    {col.sortValue &&
                      (sortKey === col.key ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="size-3" />
                        ) : (
                          <ArrowDown className="size-3" />
                        )
                      ) : (
                        <ArrowUpDown className="size-3 opacity-30" />
                      ))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.map((row, i) => (
              <tr
                key={getId(row, i)}
                className={cn(
                  "border-b transition-colors last:border-0 hover:bg-secondary/50",
                  onRowClick && "cursor-pointer"
                )}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      "px-3.5 py-2.5 align-middle",
                      col.align === "right" && "text-right",
                      col.align === "center" && "text-center",
                      hideCls(col)
                    )}
                  >
                    {col.render
                      ? col.render(row)
                      : String(((row as Record<string, unknown>)[col.key] ?? "—") as string)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
        <span>
          {filtered.length} résultat{filtered.length > 1 ? "s" : ""}
          {filtered.length > pageSize && ` · page ${page + 1} / ${pageCount}`}
        </span>
        <div className="flex items-center gap-1">
          {footer}
          {pageCount > 1 && (
            <div className="flex items-center gap-1">
              <button
                className="flex size-7 items-center justify-center rounded-md border transition-colors hover:bg-secondary disabled:opacity-40"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
                aria-label="Page précédente"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                className="flex size-7 items-center justify-center rounded-md border transition-colors hover:bg-secondary disabled:opacity-40"
                disabled={page >= pageCount - 1}
                onClick={() => setPage((p) => p + 1)}
                aria-label="Page suivante"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
