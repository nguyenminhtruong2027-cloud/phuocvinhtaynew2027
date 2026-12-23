'use client';
import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  LineChart,
  Line,
  ReferenceLine,
} from 'recharts';
function CustomBarTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-act border border-bdr rounded-xl shadow-xl p-3 text-xs">
      <p className="font-bold text-tx mb-2 pb-1 border-b border-bdr">{label}</p>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-3 mb-1">
          <div className="flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full inline-block"
              style={{ background: p.fill || p.stroke }}
            />
            <span className="text-mu">{p.name}:</span>
          </div>
          <span className="font-bold font-tabular" style={{ color: p.fill || p.stroke }}>
            {p.value}
          </span>
        </div>
      ))}
    </div>
  );
}
export default function MovementChart({
  chartData,
  type,
  kind,
}: {
  chartData: Record<string, string | number>[];
  type: string;
  kind: 'bar' | 'line';
}) {
  return kind === 'bar' ? (
    <ResponsiveContainer width="100%" height={230}>
      <BarChart data={chartData} margin={{ top: 4, right: 8, left: -10, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} opacity={0.6} />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 10, fill: '#9CA3AF' }}
          interval="preserveStartEnd"
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 10, fill: '#9CA3AF' }}
          allowDecimals={false}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip content={<CustomBarTooltip />} />
        <Legend wrapperStyle={{ fontSize: 11, color: '#D1D5DB' }} />
        {type !== 'giam' && (
          <Bar dataKey="Tăng thực tế" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={28} />
        )}
        {type !== 'tang' && (
          <Bar dataKey="Giảm thực tế" fill="#f97316" radius={[3, 3, 0, 0]} maxBarSize={28} />
        )}
      </BarChart>
    </ResponsiveContainer>
  ) : (
    <ResponsiveContainer width="100%" height={230}>
      <LineChart data={chartData} margin={{ top: 4, right: 8, left: -10, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#374151" vertical={false} opacity={0.6} />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 10, fill: '#9CA3AF' }}
          interval="preserveStartEnd"
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 10, fill: '#9CA3AF' }}
          allowDecimals={false}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip content={<CustomBarTooltip />} />
        <ReferenceLine y={0} stroke="#4B5563" strokeDasharray="4 4" />
        <Line
          type="monotone"
          dataKey="Biến động ròng"
          stroke="#38bdf8"
          strokeWidth={2.5}
          dot={{ r: 3, fill: '#38bdf8' }}
          activeDot={{ r: 5 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}
