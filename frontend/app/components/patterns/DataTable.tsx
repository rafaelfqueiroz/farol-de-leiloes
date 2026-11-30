'use client';

import Box from '@mui/material/Box';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import Typography from '@mui/material/Typography';
import type { Theme } from '@mui/material/styles';
import type { SystemStyleObject } from '@mui/system';
import { visuallyHidden } from '@mui/utils';
import { Fragment, type ReactNode } from 'react';

export interface DataColumn<Row> {
  id: string;
  /** The column's name, from the catalogue. */
  header: string;
  /** A second, quieter line of the header, such as the zone of a column of times (DS-29). */
  headerNote?: string;
  cell: (row: Row) => ReactNode;
  /** The column's width in spacing units; a column without one takes what is left. */
  width?: number;
  /** `right` for figures. */
  align?: 'right';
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
  /**
   * The layout of a list with more columns than a screen holds (SPEC-004 frame): a table from a
   * `size-reading` content width, at least `size-table-wide` wide and scrolling inside its own
   * region below that, with the first column fixed as the row header; cards under `size-reading`.
   * It follows the space the list has, not the viewport, so the sidebar and the rail count.
   */
  wide?: {
    /** The scrolling region's name: it takes focus, so the keyboard can scroll it. */
    regionLabel: string;
  };
  /** `wide` only: more about a record, on a row of its own under it; null for none. */
  rowDetail?: (row: Row) => ReactNode | null;
  /** `wide` only: what closes the table inside its frame, such as its pagination. */
  footer?: ReactNode;
  /** `wide` only: what the cards need said once, above them, that the table says in its header. */
  cardsHeader?: ReactNode;
  /** `wide` only: the same below the cards. */
  cardsFooter?: ReactNode;
  /** `wide` only: skeletons shaped like the list, under the real headings (DS-19). */
  loading?: { label: string; rows: number; cards: number };
}

/**
 * DS-17 (SPEC-009 frames): a list of records as a compact table where there is room (from `lg`,
 * beside the sidebar) and as cards below, so nothing scrolls sideways at 360 px (DS-13). The two
 * carry the same information; only one of them is displayed, so assistive technology reads one.
 * `wide` is the variant of a list with many columns. Domain-free (DS-03): the caller renders every
 * cell and card.
 */
export default function DataTable<Row>(props: DataTableProps<Row>) {
  return props.wide ? <WideTable {...props} wide={props.wide} /> : <FittedTable {...props} />;
}

function Heading<Row>({ column }: { column: DataColumn<Row> }) {
  return (
    <>
      {column.header}
      {column.headerNote ? (
        <Typography variant="caption" component="span" sx={{ display: 'block' }}>
          {column.headerNote}
        </Typography>
      ) : null}
    </>
  );
}

const headerSx = (theme: Theme) => ({
  ...theme.typography.subtitle2,
  color: 'text.secondary',
  px: 1.5,
});

function FittedTable<Row>({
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
                  align={column.align}
                  sx={(theme) => ({
                    ...headerSx(theme),
                    ...(column.width ? { width: theme.spacing(column.width) } : {}),
                  })}
                >
                  <Heading column={column} />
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
                    align={column.align}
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

/** One loading row: a record's first column, its state pill and what follows. */
const SKELETON_ROW = [
  { grow: 1, pill: false },
  { grow: 1.25, pill: true },
  { grow: 1, pill: false },
  { grow: 1, pill: false },
  { grow: 3, pill: false },
] as const;

const panelSx = (theme: Theme) => ({
  bgcolor: 'background.paper',
  border: 1,
  borderColor: 'divider',
  borderRadius: `${theme.shape.panelRadius}px`,
  minWidth: 0,
});

function WideTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  renderCard,
  cardLabel,
  wide,
  rowDetail,
  footer,
  cardsHeader,
  cardsFooter,
  loading,
}: DataTableProps<Row> & { wide: NonNullable<DataTableProps<Row>['wide']> }) {
  // the list's own width decides (DS-14: the sizes come from the theme)
  const roomy = (theme: Theme) => `@container (min-width: ${theme.layout.readingWidth}px)`;
  // the fixed column draws its edge only while there is something to scroll under it
  const scrolls = (theme: Theme) => `@container (max-width: ${theme.layout.wideTableWidth - 1}px)`;
  const stickySx = (theme: Theme): SystemStyleObject<Theme> => ({
    position: 'sticky',
    left: 0,
    zIndex: 1,
    pl: 2,
    [scrolls(theme)]: { borderRight: 1, borderRightColor: 'divider' },
  });
  const headCellSx =
    (fixed: boolean) =>
    (theme: Theme): SystemStyleObject<Theme> => ({
      ...headerSx(theme),
      px: 1,
      py: 1.25,
      verticalAlign: 'bottom',
      bgcolor: 'background.muted',
      ...(fixed ? stickySx(theme) : {}),
    });
  const bodyCellSx =
    (fixed: boolean, joined: boolean) =>
    (theme: Theme): SystemStyleObject<Theme> => ({
      px: 1,
      pt: 1.25,
      // a record with detail reads as one with the row under it
      pb: joined ? 0.75 : 1.25,
      height: theme.spacing(5.5),
      whiteSpace: 'nowrap',
      ...(joined ? { borderBottom: 0 } : {}),
      ...(fixed ? { ...(stickySx(theme) as object), bgcolor: 'background.paper' } : {}),
    });

  return (
    <Box sx={{ containerType: 'inline-size', minWidth: 0 }}>
      {loading ? (
        <Box role="status" sx={visuallyHidden}>
          {loading.label}
        </Box>
      ) : null}
      <Box
        sx={(theme) => ({
          ...panelSx(theme),
          overflow: 'hidden',
          display: 'none',
          [roomy(theme)]: { display: 'block' },
        })}
      >
        <Box
          role="region"
          aria-label={wide.regionLabel}
          tabIndex={0}
          sx={(theme) => ({
            // the screen-reader-only text of a cell is absolutely placed: it must scroll and clip
            // with its cell, not stretch the page
            position: 'relative',
            overflowX: 'auto',
            containerType: 'inline-size',
            // DS-21: the ring sits inside the region, which the card would otherwise clip
            '&:focus-visible': {
              outline: 2,
              outlineStyle: 'solid',
              outlineColor: theme.vars?.palette.focus,
              outlineOffset: -2,
            },
          })}
        >
          <Table
            size="small"
            sx={(theme) => ({
              tableLayout: 'fixed',
              // the borders of a sticky cell stay with it only when they are not collapsed
              borderCollapse: 'separate',
              minWidth: theme.layout.wideTableWidth,
              '& th, & td': { borderColor: 'divider' },
              '& tbody tr:last-of-type > *': { borderBottom: 0 },
            })}
          >
            <Box component="caption" sx={visuallyHidden}>
              {caption}
            </Box>
            <colgroup>
              {columns.map((column) => (
                <Box
                  component="col"
                  key={column.id}
                  sx={(theme) => (column.width ? { width: theme.spacing(column.width) } : {})}
                />
              ))}
            </colgroup>
            <TableHead>
              <TableRow>
                {columns.map((column, index) => (
                  <TableCell
                    key={column.id}
                    scope="col"
                    align={column.align}
                    sx={headCellSx(index === 0)}
                  >
                    <Heading column={column} />
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            {loading ? null : (
              <TableBody>
                {rows.map((row) => {
                  const detail = rowDetail?.(row) ?? null;
                  return (
                    <Fragment key={rowKey(row)}>
                      <TableRow>
                        {columns.map((column, index) => (
                          <TableCell
                            key={column.id}
                            component={index === 0 ? 'th' : 'td'}
                            scope={index === 0 ? 'row' : undefined}
                            align={column.align}
                            sx={bodyCellSx(index === 0, detail !== null)}
                          >
                            {column.cell(row)}
                          </TableCell>
                        ))}
                      </TableRow>
                      {detail === null ? null : (
                        <TableRow>
                          <TableCell colSpan={columns.length} sx={{ px: 0, pt: 0, pb: 1.25 }}>
                            {/* stays in view while the columns scroll under it */}
                            <Box
                              sx={(theme) => ({
                                position: 'sticky',
                                left: theme.spacing(2),
                                width: `calc(100cqw - ${theme.spacing(4)})`,
                              })}
                            >
                              {detail}
                            </Box>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            )}
          </Table>
        </Box>
        {loading ? (
          <Box aria-hidden>
            {Array.from({ length: loading.rows }, (_, index) => (
              <Box
                key={index}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  height: (theme) => theme.spacing(6.25),
                  gap: 2,
                  px: 2,
                  py: 1.75,
                  borderTop: index ? 1 : 0,
                  borderColor: 'divider',
                }}
              >
                {SKELETON_ROW.map(({ grow, pill }, part) => (
                  <Skeleton
                    key={part}
                    variant="rounded"
                    height={pill ? 22 : 16}
                    sx={(theme) => ({
                      flex: grow,
                      ...(pill ? { borderRadius: `${theme.shape.pillRadius}px` } : {}),
                    })}
                  />
                ))}
              </Box>
            ))}
          </Box>
        ) : null}
        {footer ? <Box sx={{ borderTop: 1, borderColor: 'divider' }}>{footer}</Box> : null}
      </Box>

      <Box sx={(theme) => ({ [roomy(theme)]: { display: 'none' }, minWidth: 0 })}>
        {cardsHeader ? <Box sx={{ mb: 1.5 }}>{cardsHeader}</Box> : null}
        {loading ? (
          <Stack spacing={1.5} aria-hidden>
            {Array.from({ length: loading.cards }, (_, index) => (
              <Box key={index} sx={(theme) => ({ ...panelSx(theme), px: 2, py: 1.5 })}>
                <Skeleton width="60%" height={24} />
                <Skeleton width="40%" />
                <Skeleton />
                <Skeleton width="80%" />
              </Box>
            ))}
          </Stack>
        ) : (
          <Stack
            component="ul"
            spacing={1.5}
            aria-label={caption}
            sx={{ m: 0, p: 0, listStyle: 'none' }}
          >
            {rows.map((row) => (
              <Box
                component="li"
                key={rowKey(row)}
                aria-label={cardLabel(row)}
                sx={(theme) => ({
                  ...panelSx(theme),
                  px: 2,
                  py: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1.25,
                  overflowWrap: 'anywhere',
                })}
              >
                {renderCard(row)}
              </Box>
            ))}
          </Stack>
        )}
        {cardsFooter ? <Box sx={{ mt: 1.5 }}>{cardsFooter}</Box> : null}
      </Box>
    </Box>
  );
}
