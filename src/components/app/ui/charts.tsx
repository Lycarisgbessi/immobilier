"use client";

// ————— Graphiques Recharts stylés « luxe discret » —————
import * as React from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  LineChart,
  Line,
} from "recharts";
import { fmtMoney, fmtMoneyShort } from "@/lib/format";

export const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "#8A8578",
  "#4A7A66",
  "#8C6A3F",
];

function ChartTooltip({
  active,
  payload,
  label,
  formatter,
}: {
  active?: boolean;
  payload?: { name?: string; value?: number; color?: string; dataKey?: string }[];
  label?: string;
  formatter?: (v: number) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-[12px] shadow-md">
      {label && <p className="mb-1 font-medium">{label}</p>}
      {payload.map((p, i) => (
        <p key={i} className="flex items-center gap-2 tnum">
          <span className="inline-block size-2 rounded-full" style={{ background: p.color }} />
          <span className="text-muted-foreground">{p.name} :</span>
          <span>{formatter ? formatter(Number(p.value)) : fmtMoneyShort(Number(p.value))}</span>
        </p>
      ))}
    </div>
  );
}

const axisStyle = { fontSize: 11, fill: "var(--muted-foreground)" };

export function InOutChart({
  data,
  height = 260,
}: {
  data: { label: string; rents: number; otherIn: number; out: number }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={3}>
        <CartesianGrid strokeDasharray="1 4" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={axisStyle} axisLine={{ stroke: "var(--border)" }} tickLine={false} />
        <YAxis
          tick={axisStyle}
          axisLine={false}
          tickLine={false}
          width={64}
          tickFormatter={(v: number) => fmtMoneyShort(v).replace(/\u00A0GNF/, "")}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--secondary)" }} />
        <Legend
          wrapperStyle={{ fontSize: 12 }}
          formatter={(v) => <span style={{ color: "var(--muted-foreground)" }}>{v}</span>}
        />
        <Bar dataKey="rents" name="Loyers encaissés" fill="var(--chart-2)" radius={[3, 3, 0, 0]} maxBarSize={26} />
        <Bar dataKey="otherIn" name="Autres entrées" fill="var(--chart-1)" radius={[3, 3, 0, 0]} maxBarSize={26} />
        <Bar dataKey="out" name="Sorties" fill="var(--chart-4)" radius={[3, 3, 0, 0]} maxBarSize={26} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function CategoryPie({
  data,
  height = 240,
}: {
  data: { label: string; amount: number }[];
  height?: number;
}) {
  const total = data.reduce((s, d) => s + d.amount, 0);
  if (total === 0) {
    return (
      <div className="flex h-[240px] items-center justify-center text-[13px] text-muted-foreground">
        Aucune charge sur la période
      </div>
    );
  }
  return (
    <ResponsiveContainer width="100%" height={height}>
      <PieChart>
        <Pie
          data={data}
          dataKey="amount"
          nameKey="label"
          innerRadius="58%"
          outerRadius="82%"
          paddingAngle={2}
          stroke="var(--card)"
          strokeWidth={2}
        >
          {data.map((_, i) => (
            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<ChartTooltip />} />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function TrendArea({
  data,
  dataKey = "net",
  height = 200,
  color = "var(--chart-1)",
  label = "Résultat net",
}: {
  data: Record<string, string | number>[];
  dataKey?: string;
  height?: number;
  color?: string;
  label?: string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={`grad-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="1 4" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={axisStyle} axisLine={{ stroke: "var(--border)" }} tickLine={false} />
        <YAxis
          tick={axisStyle}
          axisLine={false}
          tickLine={false}
          width={64}
          tickFormatter={(v: number) => fmtMoneyShort(v).replace(/\u00A0GNF/, "")}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border)" }} />
        <Area
          type="monotone"
          dataKey={dataKey}
          name={label}
          stroke={color}
          strokeWidth={1.5}
          fill={`url(#grad-${dataKey})`}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function CompareBars({
  data,
  height = 300,
}: {
  data: { name: string; value: number }[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
        <CartesianGrid strokeDasharray="1 4" stroke="var(--border)" horizontal={false} />
        <XAxis
          type="number"
          tick={axisStyle}
          axisLine={false}
          tickLine={false}
          tickFormatter={(v: number) => fmtMoneyShort(v).replace(/\u00A0GNF/, "")}
        />
        <YAxis type="category" dataKey="name" tick={axisStyle} axisLine={false} tickLine={false} width={150} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "var(--secondary)" }} />
        <Bar dataKey="value" fill="var(--chart-1)" radius={[0, 3, 3, 0]} maxBarSize={18} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function RentTrendLine({
  data,
  height = 220,
}: {
  data: Record<string, string | number>[];
  height?: number;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="1 4" stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tick={axisStyle} axisLine={{ stroke: "var(--border)" }} tickLine={false} />
        <YAxis
          tick={axisStyle}
          axisLine={false}
          tickLine={false}
          width={64}
          tickFormatter={(v: number) => fmtMoneyShort(v).replace(/\u00A0GNF/, "")}
        />
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border)" }} />
        <Line
          type="monotone"
          dataKey="rents"
          name="Loyers encaissés"
          stroke="var(--chart-2)"
          strokeWidth={1.5}
          dot={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export { fmtMoney, fmtMoneyShort };
