import { useEffect, useMemo, useState } from "react"

import { SelectControl } from "@/components/ui/field"
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import { useI18n } from "../../i18n.js"

export function useTablePagination(
  totalItems: number,
  options: {
    initialPageSize?: number
    resetKey?: unknown
  } = {}
) {
  const { initialPageSize = 10, resetKey } = options
  const [pageIndex, setPageIndex] = useState(0)
  const [pageSize, setPageSize] = useState(initialPageSize)
  const pageCount = Math.max(1, Math.ceil(totalItems / pageSize))

  useEffect(() => {
    setPageIndex(0)
  }, [pageSize, resetKey])

  useEffect(() => {
    setPageIndex((current) => Math.min(current, pageCount - 1))
  }, [pageCount])

  const startIndex = pageIndex * pageSize
  const endIndex = Math.min(startIndex + pageSize, totalItems)

  return {
    pageIndex,
    pageCount,
    pageSize,
    setPageIndex,
    setPageSize,
    startIndex,
    endIndex,
  }
}

export function TablePagination({
  pageIndex,
  pageCount,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: {
  pageIndex: number
  pageCount: number
  pageSize: number
  totalItems: number
  onPageChange: (pageIndex: number) => void
  onPageSizeChange: (pageSize: number) => void
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
}) {
  const { t } = useI18n()
  const start = totalItems === 0 ? 0 : pageIndex * pageSize + 1
  const end = Math.min((pageIndex + 1) * pageSize, totalItems)
  const pages = useMemo(
    () => paginationPages(pageIndex, pageCount),
    [pageCount, pageIndex]
  )
  const nextAvailable = pageIndex < pageCount - 1 || hasMore

  return (
    <div className="table-pagination-shell">
      <span className="table-pagination-range">
        {t("table.range", {
          start: start.toLocaleString(),
          end: end.toLocaleString(),
          total: totalItems.toLocaleString(),
        })}
      </span>
      <Pagination className="table-pagination">
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious
              href="#"
              label={t("table.previous")}
              aria-disabled={pageIndex === 0}
              tabIndex={pageIndex === 0 ? -1 : undefined}
              className={
                pageIndex === 0
                  ? "pointer-events-none opacity-45"
                  : undefined
              }
              onClick={(event) => {
                event.preventDefault()
                if (pageIndex > 0) {
                  onPageChange(pageIndex - 1)
                }
              }}
            />
          </PaginationItem>
          {pages.map((item, index) =>
            item === "ellipsis" ? (
              <PaginationItem key={`ellipsis-${index}`}>
                <PaginationEllipsis />
              </PaginationItem>
            ) : (
              <PaginationItem key={item}>
                <PaginationLink
                  href="#"
                  isActive={item === pageIndex}
                  aria-label={t("table.page", { page: item + 1 })}
                  onClick={(event) => {
                    event.preventDefault()
                    onPageChange(item)
                  }}
                >
                  {item + 1}
                </PaginationLink>
              </PaginationItem>
            )
          )}
          <PaginationItem>
            <PaginationNext
              href="#"
              label={loadingMore ? t("common.loading") : t("table.next")}
              aria-disabled={!nextAvailable}
              tabIndex={!nextAvailable ? -1 : undefined}
              className={
                !nextAvailable
                  ? "pointer-events-none opacity-45"
                  : undefined
              }
              onClick={(event) => {
                event.preventDefault()
                if (pageIndex < pageCount - 1) {
                  onPageChange(pageIndex + 1)
                } else if (hasMore) {
                  onLoadMore?.()
                }
              }}
            />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
      <div className="table-pagination-size">
        <span>{t("table.rowsPerPage")}</span>
        <SelectControl
          value={String(pageSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
          options={[10, 20, 50].map((size) => ({
            value: String(size),
            label: String(size),
          }))}
          ariaLabel={t("table.rowsPerPage")}
        />
      </div>
    </div>
  )
}

function paginationPages(
  currentPage: number,
  pageCount: number
): Array<number | "ellipsis"> {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, index) => index)
  }
  const pages = new Set([0, pageCount - 1])
  for (
    let page = Math.max(1, currentPage - 1);
    page <= Math.min(pageCount - 2, currentPage + 1);
    page += 1
  ) {
    pages.add(page)
  }
  const sorted = [...pages].sort((left, right) => left - right)
  const result: Array<number | "ellipsis"> = []
  for (const page of sorted) {
    const previous = result.at(-1)
    if (
      typeof previous === "number" &&
      page - previous > 1
    ) {
      result.push("ellipsis")
    }
    result.push(page)
  }
  return result
}
