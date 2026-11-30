'use client';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { visuallyHidden } from '@mui/utils';
import type { ReactNode } from 'react';

export interface DataColumn<Row> {
  id: string;
  /** The column's name, from the catalogue. */
  header: string;
  cell: (row: Row) => ReactNode;
  /** The column's width in spacing units; a column without one takes what is left. */
  width?: number;
}

export interface DataTableProps<Row> {
  /** The table's name, for assistive technology; visually hidden. */
  caption: string;
  columns: readonly DataColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  /** The same row as a card: what a screen too narrow for the table shows (DS-13). */
  renderCard: (row: Row) => ReactNode;
  /** The card's accessible name. */
  cardLabel: (row: Row) => string;
}

/**
 * DS-17 (SPEC-009 frames): a list of records as a compact table where there is room (from `lg`,
 * beside the sidebar) and as cards below, so nothing scrolls sideways at 360 px (DS-13). The two
 * carry the same information; only one of them is displayed, so assistive technology reads one.
 * Domain-free (DS-03): the caller renders every cell and card.
 */
export default function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  renderCard,
  cardLabel,
}: DataTableProps<Row>) {
  return (
    <>
      <Box
        sx={{
          display: { xs: 'none', lg: 'block' },
          overflowX: 'auto',
          border: 1,
          borderColor: 'divider',
          borderRadius: 1,
        }}
      >
        <Table size="small" sx={{ tableLayout: 'fixed' }}>
          <Box component="caption" sx={visuallyHidden}>
            {caption}
          </Box>
          <TableHead sx={{ bgcolor: 'background.muted' }}>
            <TableRow>
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  scope="col"
                  sx={(theme) => ({
                    ...theme.typography.subtitle2,
                    color: 'text.secondary',
                    px: 1.5,
                    ...(column.width ? { width: theme.spacing(column.width) } : {}),
                  })}
                >
                  {column.header}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((column) => (
                  <TableCell
                    key={column.id}
                    sx={(theme) => ({
                      height: theme.spacing(5.5),
                      px: 1.5,
                      overflowWrap: 'anywhere',
                    })}
                  >
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      <Stack
        component="ul"
        spacing={1}
        aria-label={caption}
        sx={{ display: { xs: 'flex', lg: 'none' }, m: 0, p: 0, listStyle: 'none' }}
      >
        {rows.map((row) => (
          <Box
            component="li"
            key={rowKey(row)}
            aria-label={cardLabel(row)}
            sx={{
              border: 1,
              borderColor: 'divider',
              borderRadius: 1,
              px: 2,
              py: 1.5,
              display: 'flex',
              flexDirection: 'column',
              gap: 1,
              minWidth: 0,
              overflowWrap: 'anywhere',
            }}
          >
            {renderCard(row)}
          </Box>
        ))}
      </Stack>
    </>
  );
}
