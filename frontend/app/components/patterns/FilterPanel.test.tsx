import TextField from '@mui/material/TextField';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import FilterPanel from './FilterPanel';
import MoneyRangeField from './MoneyRangeField';

interface Value {
  city: string;
}

const EMPTY: Value = { city: '' };

// jsdom evaluates no media query: both layouts are in the DOM and the rules that choose between
// them are read from the stylesheet (DS-01, breakpoint `md` = 900 px)
function displayNoneAt(element: Element, query: RegExp) {
  const hits: string[] = [];
  const visit = (rules: CSSRuleList, media: string | null) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) visit(rule.cssRules, rule.conditionText);
      else if (
        rule instanceof CSSStyleRule &&
        media !== null &&
        query.test(media) &&
        element.matches(rule.selectorText) &&
        rule.style.display === 'none'
      )
        hits.push(media);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) visit(sheet.cssRules, null);
  return hits.length > 0;
}

const panelOf = () => screen.getByRole('complementary', { name: 'Filtros' });
const inDialog = () => within(screen.getByRole('dialog'));

function renderPanel(
  props: Partial<React.ComponentProps<typeof FilterPanel<Value>>> & {
    scheme?: 'light' | 'dark';
  } = {},
) {
  const { scheme, ...rest } = props;
  const onChange = vi.fn();
  const onDraftChange = vi.fn();
  const view = renderWithProviders(
    <FilterPanel<Value>
      value={{ city: 'Natal' }}
      emptyValue={EMPTY}
      onChange={onChange}
      onDraftChange={onDraftChange}
      appliedCount={1}
      resultCount={12}
      {...rest}
    >
      {(value, setValue) => (
        <TextField
          label="Cidade"
          value={value.city}
          onChange={(event) => setValue({ city: event.target.value })}
        />
      )}
    </FilterPanel>,
    { scheme },
  );
  return { ...view, onChange, onDraftChange };
}

describe('FilterPanel layout (both in the markup, one shown by breakpoint)', () => {
  it.each(['light', 'dark'] as const)(
    'is a labelled column with the filters and passes axe (%s)',
    async (scheme) => {
      const { container } = renderPanel({ scheme, top: <p>Filtros salvos aqui</p> });

      const panel = screen.getByRole('complementary', { name: 'Filtros' });
      expect(within(panel).getByLabelText('Cidade')).toHaveValue('Natal');
      expect(within(panel).getByText('Filtros salvos aqui')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('renders the column and the opener together, and the breakpoint hides one each', () => {
    renderPanel();

    const panel = screen.getByRole('complementary', { name: 'Filtros' });
    const opener = screen.getByRole('button', { name: 'Filtros, 1 aplicado' });
    // the column is hidden below md (max-width), the opener from md up (min-width)
    expect(displayNoneAt(panel, /max-width/)).toBe(true);
    expect(displayNoneAt(panel, /min-width/)).toBe(false);
    expect(displayNoneAt(opener, /min-width:\s*900px/)).toBe(true);
    expect(displayNoneAt(opener, /max-width/)).toBe(false);
  });

  it('hands every change to the parent at once, with no draft', async () => {
    const user = userEvent.setup();
    const { onChange, onDraftChange } = renderPanel({ value: EMPTY, appliedCount: 0 });

    await user.type(within(panelOf()).getByLabelText('Cidade'), 'N');

    expect(onChange).toHaveBeenCalledWith({ city: 'N' });
    expect(onDraftChange).not.toHaveBeenCalled();
  });

  it('shows "Limpar filtros" only when something is applied, and clears to the empty value', async () => {
    const user = userEvent.setup();
    const { onChange, rerender } = renderPanel();

    await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(onChange).toHaveBeenCalledWith(EMPTY);

    rerender(<div />);
    renderPanel({ appliedCount: 0 });
    expect(screen.queryByRole('button', { name: 'Limpar filtros' })).not.toBeInTheDocument();
  });
});

describe('FilterPanel on a phone', () => {
  it.each([
    [0, 'Filtros'],
    [1, 'Filtros, 1 aplicado'],
    [3, 'Filtros, 3 aplicados'],
  ])('opens from a button that says how many filters are applied (%i)', (count, name) => {
    renderPanel({ appliedCount: count });

    const opener = screen.getByRole('button', { name });
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it.each(['light', 'dark'] as const)(
    'is a full-screen dialog with the filters and a footer, and passes axe (%s)',
    async (scheme) => {
      const user = userEvent.setup();
      renderPanel({ scheme, top: <p>Filtros salvos aqui</p> });

      await user.click(screen.getByRole('button', { name: 'Filtros, 1 aplicado' }));

      const dialog = screen.getByRole('dialog', { name: 'Filtros' });
      expect(dialog.className).toContain('MuiDialog-paperFullScreen');
      expect(within(dialog).getByLabelText('Cidade')).toHaveValue('Natal');
      expect(within(dialog).getByText('Filtros salvos aqui')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Fechar filtros' })).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Ver 12 imóveis' })).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Limpar filtros' })).toBeInTheDocument();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it.each([
    [0, 'Ver 0 imóveis'],
    [1, 'Ver 1 imóvel'],
    [12, 'Ver 12 imóveis'],
    [1234, 'Ver 1.234 imóveis'],
    [null, 'Ver imóveis'],
  ])('words the confirm button for %s results', async (count, name) => {
    const user = userEvent.setup();
    renderPanel({ resultCount: count });

    await user.click(screen.getByRole('button', { name: /^Filtros/ }));

    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('keeps focus in the dialog and gives it back to the opener on close', async () => {
    const user = userEvent.setup();
    renderPanel();
    const opener = screen.getByRole('button', { name: 'Filtros, 1 aplicado' });

    await user.click(opener);
    const dialog = screen.getByRole('dialog');
    for (let i = 0; i < 8; i += 1) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }

    await user.click(screen.getByRole('button', { name: 'Fechar filtros' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(opener).toHaveFocus();
  });

  it('applies the draft only on "Ver N imóveis", and tells the parent about the draft as it grows', async () => {
    const user = userEvent.setup();
    const { onChange, onDraftChange } = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    onDraftChange.mockClear();
    await user.type(inDialog().getByLabelText('Cidade'), 'x');
    expect(onDraftChange).toHaveBeenLastCalledWith({ city: 'Natalx' });
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Ver 12 imóveis' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ city: 'Natalx' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^Filtros/ })).toHaveFocus();
  });

  it.each([
    [
      'the close button',
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Fechar filtros' })),
    ],
    ['Esc', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
  ])('drops the draft when it is closed with %s', async (_name, close) => {
    const user = userEvent.setup();
    const { onChange } = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    await user.type(inDialog().getByLabelText('Cidade'), 'x');
    await close(user);
    expect(onChange).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // reopened, it starts from what is applied
    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    expect(inDialog().getByLabelText('Cidade')).toHaveValue('Natal');
  });

  it('"Limpar filtros" empties the draft but applies nothing until confirmed', async () => {
    const user = userEvent.setup();
    const { onChange, onDraftChange } = renderPanel();

    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));

    expect(inDialog().getByLabelText('Cidade')).toHaveValue('');
    expect(onDraftChange).toHaveBeenLastCalledWith(EMPTY);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /^Ver/ }));
    expect(onChange).toHaveBeenCalledWith(EMPTY);
  });

  it('applies a price typed and not blurred when "Ver N imóveis" is tapped (change mode)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    interface Prices {
      minPrice: string | null;
      maxPrice: string | null;
    }
    const none: Prices = { minPrice: null, maxPrice: null };
    renderWithProviders(
      <FilterPanel<Prices>
        value={none}
        emptyValue={none}
        onChange={onChange}
        appliedCount={0}
        resultCount={3}
      >
        {(value, setValue, { commitOn }) => (
          <MoneyRangeField
            legend="Lance mínimo atual"
            value={{ min: value.minPrice, max: value.maxPrice }}
            onChange={(next) => setValue({ minPrice: next.min, maxPrice: next.max })}
            commitOn={commitOn}
          />
        )}
      </FilterPanel>,
    );

    await user.click(screen.getByRole('button', { name: /^Filtros/ }));
    await user.type(inDialog().getByLabelText('De'), '150000');
    // iOS Safari may not blur the input on a tap: click without moving focus
    fireEvent.click(screen.getByRole('button', { name: 'Ver 3 imóveis' }));

    expect(onChange).toHaveBeenCalledWith({ minPrice: '150000.00', maxPrice: null });
  });
});
