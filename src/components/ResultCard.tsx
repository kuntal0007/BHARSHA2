import { CheckCircle2, Hash, MapPin, User } from 'lucide-react';
import { motion } from 'motion/react';
import type { PublicRecord } from '../types/search';

interface ResultCardProps {
  record: PublicRecord;
  index: number;
}

export function ResultCard({ record, index }: ResultCardProps) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(index * 0.04, 0.24), ease: [0.16, 1, 0.3, 1] }}
      className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 transition-colors hover:border-blue-300"
      aria-label={`Search result for ${record.name}`}
    >
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>Search Result</span>
        </div>
        <span className="text-xs font-medium text-slate-500 tabular-nums">
          Record #{index + 1}
        </span>
      </div>

      <dl className="mt-4 divide-y divide-slate-100">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 py-3 first:pt-0">
          <dt className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <User className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
            <span>Name</span>
          </dt>
          <dd className="text-base font-semibold text-slate-900 sm:text-right">
            {record.name}
          </dd>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 py-3">
          <dt className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <Hash className="h-4 w-4 text-blue-700 shrink-0" aria-hidden="true" />
            <span>Serial Number</span>
          </dt>
          <dd className="font-mono text-base font-semibold text-slate-900 tabular-nums sm:text-right">
            {record.serialNumber}
          </dd>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 py-3 last:pb-0">
          <dt className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <MapPin className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>GP / Ward Name</span>
          </dt>
          <dd className="text-base font-medium text-slate-800 sm:text-right">
            {record.gpWardName}
          </dd>
        </div>
      </dl>
    </motion.article>
  );
}
