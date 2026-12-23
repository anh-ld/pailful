import { DataTable as BaseDataTable } from "nsh/base";
import type { DataTableProps } from "nsh/base";

export const ROW_HEIGHT = 20;
/** The titles, down to the line under them. */
export const TITLES_HEIGHT = 28;
// shortcut: the 5 points above the first row stay when rows scroll, until nsh's table can pad its rows.
export const HEADER_HEIGHT = TITLES_HEIGHT + 5;

/** The app's look of nsh's virtualized table: inset, striped rows, as in Finder's list view. */
export function DataTable<T>(props: DataTableProps<T>) {
  return (
    <BaseDataTable
      {...props}
      class="flex-1"
      rowHeight={ROW_HEIGHT}
      headerHeight={HEADER_HEIGHT}
      fontSize={13}
      stripe
      columnSelectable={false}
      movableColumns={false}
      selectOnModifierPress={false}
      classes={{
        root: "rounded-none border-0 bg-transparent",
        header: "border-0 bg-transparent",
        headerCell: "px-2 pb-[5px] text-xs font-medium text-muted-foreground",
        headerCellSorted: "text-foreground",
        sortAscending: "opacity-0 selected:opacity-100",
        sortDescending: "opacity-0 selected:opacity-100",
        row: "rounded-md border-0",
        rowOdd: "bg-muted",
        rowHover: "",
        rowSelected: "",
        rowActive: "",
        cell: "border-0 px-2 text-sm text-muted-foreground",
        resizeHandle: "mt-1 mb-[9px] bg-border",
      }}
    />
  );
}
