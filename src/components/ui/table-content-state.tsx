import type { ReactNode } from "react";

import ErrorState from "./ErrorState";
import { TableCell, TableRow } from "./table";

interface TableContentStateProps {
  colSpan: number;
  loadingMessage?: string;
  error?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
  children?: ReactNode;
}

interface TableSkeletonRowsProps {
  columnCount: number;
  loadingMessage: string;
  rowCount?: number;
  rowClassName?: string;
  rowsClassName?: string;
  containerClassName?: string;
  renderRow?: (row: number) => ReactNode;
}

export function TableSkeletonRows({
  columnCount,
  loadingMessage,
  rowCount = 4,
  rowClassName = "gap-4",
  rowsClassName = "space-y-5",
  containerClassName = "w-full px-5",
  renderRow,
}: TableSkeletonRowsProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={containerClassName}
    >
      <span className="sr-only">{loadingMessage}</span>
      <div aria-hidden="true" className={`animate-pulse ${rowsClassName}`}>
        {Array.from({ length: rowCount }, (_, row) => (
          <div
            key={row}
            className={`grid ${rowClassName}`}
            style={
              renderRow
                ? undefined
                : {
                    gridTemplateColumns: `repeat(${columnCount}, minmax(0, 1fr))`,
                  }
            }
          >
            {renderRow
              ? renderRow(row)
              : Array.from({ length: columnCount }, (_, column) => (
                  <div
                    key={column}
                    className={`h-3 rounded bg-muted ${
                      column === 0 ? "w-3/4" : "w-full"
                    }`}
                  />
                ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TableContentState({
  colSpan,
  loadingMessage,
  error,
  retryLabel,
  onRetry,
  children,
}: TableContentStateProps) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={colSpan} className="h-72 p-0">
        <div className="flex min-h-64 items-center justify-center text-center">
          {error ? (
            <ErrorState
              message={error}
              retryLabel={retryLabel}
              onRetry={onRetry}
            />
          ) : loadingMessage ? (
            <TableSkeletonRows
              columnCount={colSpan}
              loadingMessage={loadingMessage}
            />
          ) : (
            children
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}
