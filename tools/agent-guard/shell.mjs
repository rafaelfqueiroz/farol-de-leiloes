// The little of the shell's grammar the agent guard needs (DV-19): which simple commands a text runs,
// with their words unquoted. Best-effort by design: it expands no variable, glob or alias.

/** Stands for text only the shell can know, such as a command substitution. */
export const UNKNOWN = '$()';
/** Stands for the root of the repository of the current folder. No variable can have this name. */
export const REPOSITORY_ROOT = '${.root}';
/** Substitutions that print the current branch: git resolves HEAD to the same one. */
const PRINTS_CURRENT_BRANCH =
  /^\s*git (?:branch --show-current|rev-parse --abbrev-ref HEAD|symbolic-ref --short HEAD)\s*$/;
/** Substitutions that print a folder the guard can find, and the text that stands for each. */
const PRINTS_FOLDER = [
  [/^\s*git rev-parse --show-toplevel(?:\s+2>\s*\/dev\/null)?\s*$/, REPOSITORY_ROOT],
  [/^\s*pwd\s*$/, '${PWD}'],
];
const ENDS_WORD = ' \t\r\n;&|<>()';

/** What a substitution prints, as far as the guard can tell from its text. */
function printed(substitution) {
  if (PRINTS_CURRENT_BRANCH.test(substitution)) return 'HEAD';
  return PRINTS_FOLDER.find(([pattern]) => pattern.test(substitution))?.[1] ?? UNKNOWN;
}

class Unterminated extends Error {}

const newCommand = () => ({ words: [], reads: [], writes: [], stdin: '' });

class Parser {
  constructor(text) {
    this.text = text;
    this.at = 0;
    this.heredocs = [];
  }

  /** Reads commands into `out` up to `end`, so that `out` keeps what was read before a syntax error. */
  list(out, end = '') {
    let command = newCommand();
    const flush = () => {
      if (command.words.length + command.reads.length + command.writes.length) out.push(command);
      command = newCommand();
    };
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === end) {
        flush();
        this.at += 1;
        return;
      }
      if (char === '\n') {
        flush();
        this.at += 1;
        this.heredocBodies();
      } else if (' \t\r'.includes(char)) {
        this.at += 1;
      } else if (this.text.startsWith('\\\n', this.at)) {
        this.at += 2;
      } else if (char === '#') {
        while (this.at < this.text.length && this.text[this.at] !== '\n') this.at += 1;
      } else if (char === '&' && this.text[this.at + 1] === '>') {
        this.at += 1;
      } else if (';|&)'.includes(char)) {
        flush();
        const isDouble = this.text.startsWith('||', this.at);
        if (char === '|' && !isDouble && out.length) out.at(-1).isPiped = true;
        this.at += isDouble ? 2 : 1;
      } else if (this.text.startsWith('((', this.at) && this.arithmetic(out)) {
        // Nothing to add: the substitutions in it are already in `out`.
      } else if (char === '(') {
        flush();
        this.at += 1;
        this.group(out);
      } else if (char === '<' || char === '>') {
        this.redirection(command, out);
      } else {
        const word = this.word(out);
        const isDescriptor = /^\d+$/.test(word) && '<>'.includes(this.text[this.at] || ' ');
        if (!isDescriptor) command.words.push(word);
      }
    }
    if (end) throw new Unterminated();
    flush();
  }

  /**
   * The commands of `( … )`, which cannot change the folder or the variables of the ones after it.
   * For a substitution, `givesArguments` says whether another command gets the text they print.
   */
  group(out, givesArguments) {
    const group = [];
    out.push({ group, givesArguments });
    this.list(group, ')');
  }

  redirection(command, out) {
    const [operator] = /^(?:<<<|<<-?|<\(|>\(|<&|>&|<>|>>|>\||<|>)/.exec(
      this.text.slice(this.at, this.at + 3),
    );
    this.at += operator.length;
    if (operator.endsWith('(')) {
      // The other command gets a file with the text in it, to compare or to count.
      this.group(out, false);
      command.words.push(UNKNOWN);
      return;
    }
    while (' \t'.includes(this.text[this.at] || '\n')) this.at += 1;
    if (operator === '<' && this.text.startsWith('<(', this.at)) {
      // `done < <(…)`: what a loop reads.
      this.at += 2;
      this.group(out, true);
      return;
    }
    const start = this.at;
    const target = this.word(out);
    if (operator === '<<' || operator === '<<-') {
      const isQuoted = /['"\\]/.test(this.text.slice(start, this.at));
      this.heredocs.push({
        command,
        out,
        target,
        isQuoted,
        stripsTabs: operator === '<<-',
      });
    } else if (operator === '<<<') {
      command.stdin = target;
    } else if (operator.startsWith('<')) {
      command.reads.push(target);
    } else {
      command.writes.push(target);
    }
  }

  heredocBodies() {
    for (const { command, out, target, isQuoted, stripsTabs } of this.heredocs.splice(0)) {
      const body = [];
      while (this.at < this.text.length) {
        const newline = this.text.indexOf('\n', this.at);
        const end = newline < 0 ? this.text.length : newline;
        const text = this.text.slice(this.at, end);
        const line = stripsTabs ? text.replace(/^\t+/, '') : text;
        this.at = end + 1;
        if (line === target) break;
        body.push(line);
      }
      command.stdin = body.join('\n');
      if (!isQuoted) new Parser(command.stdin).expansions(out);
    }
  }

  /** The substitutions of an unquoted here-document, whose other text runs nothing. */
  expansions(out) {
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === '\\') this.at += 2;
      else if (char === '$') this.dollar(out);
      else if (char === '`') this.backticks(out);
      else this.at += 1;
    }
  }

  word(out) {
    let word = '';
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === '(' && /^\w+\+?=$/.test(word)) {
        // An array holds words, not commands; only its substitutions run.
        this.at += 1;
        const elements = [];
        this.list(elements, ')');
        out.push(...elements.filter((element) => element.group));
        return word + UNKNOWN;
      }
      if (ENDS_WORD.includes(char)) break;
      if (char === '\\') {
        const next = this.text[this.at + 1] ?? '';
        word += next === '\n' ? '' : next;
        this.at += 2;
      } else if (char === "'") {
        word += this.upTo("'");
      } else if (char === '"') {
        word += this.doubleQuoted(out);
      } else if (this.text.startsWith("$'", this.at)) {
        this.at += 1;
        word += this.upTo("'", true);
      } else if (char === '$') {
        word += this.dollar(out);
      } else if (char === '`') {
        word += this.backticks(out);
      } else {
        word += char;
        this.at += 1;
      }
    }
    return word;
  }

  /** The text between the quote at the current position and the next one. */
  upTo(quote, hasEscapes = false) {
    let text = '';
    for (this.at += 1; this.at < this.text.length; this.at += 1) {
      const char = this.text[this.at];
      if (char === quote) {
        this.at += 1;
        return text;
      }
      if (hasEscapes && char === '\\') {
        this.at += 1;
        text += this.text[this.at] ?? '';
      } else {
        text += char;
      }
    }
    throw new Unterminated();
  }

  doubleQuoted(out) {
    let text = '';
    this.at += 1;
    while (this.at < this.text.length) {
      const char = this.text[this.at];
      if (char === '"') {
        this.at += 1;
        return text;
      }
      if (char === '\\') {
        const next = this.text[this.at + 1] ?? '';
        if (next !== '\n') text += '$`"\\'.includes(next) ? next : char + next;
        this.at += 2;
      } else if (char === '$') {
        text += this.dollar(out);
      } else if (char === '`') {
        text += this.backticks(out);
      } else {
        text += char;
        this.at += 1;
      }
    }
    throw new Unterminated();
  }

  /**
   * Skips `((…))` at the current position: `<<` and `;` mean something else in it, and only its
   * substitutions run. Returns false, as the shell decides, for a subshell that begins with
   * another one, `((a); b)`.
   */
  arithmetic(out) {
    const start = this.at;
    this.at += 2;
    try {
      this.skipNested('(', ')');
    } catch {
      this.at = start;
      return false;
    }
    if (this.text[this.at] !== ')') {
      this.at = start;
      return false;
    }
    new Parser(this.text.slice(start + 2, this.at - 1)).expansions(out);
    this.at += 1;
    return true;
  }

  /** `$(…)`, `$((…))`, its old form `$[…]`, `${…}` or a plain `$`. */
  dollar(out) {
    const start = this.at;
    if (this.text.startsWith('$((', start)) {
      this.at += 1;
      if (this.arithmetic(out)) return UNKNOWN;
    }
    this.at = start + 2;
    if (this.text.startsWith('$[', start)) {
      this.skipNested('[', ']');
      new Parser(this.text.slice(start + 2, this.at - 1)).expansions(out);
      return UNKNOWN;
    }
    if (this.text.startsWith('$(', start)) {
      this.group(out, true);
      return printed(this.text.slice(start + 2, this.at - 1));
    }
    if (this.text.startsWith('${', start)) {
      this.skipNested('{', '}');
      return this.text.slice(start, this.at);
    }
    this.at = start + 1;
    return '$';
  }

  skipNested(open, close) {
    for (let depth = 1; depth > 0; this.at += 1) {
      if (this.at >= this.text.length) throw new Unterminated();
      if (this.text[this.at] === open) depth += 1;
      if (this.text[this.at] === close) depth -= 1;
    }
  }

  backticks(out) {
    let inner = '';
    for (this.at += 1; this.text[this.at] !== '`'; this.at += 1) {
      if (this.at >= this.text.length) throw new Unterminated();
      if (this.text[this.at] === '\\' && '`\\$'.includes(this.text[this.at + 1] || ' '))
        this.at += 1;
      inner += this.text[this.at];
    }
    this.at += 1;
    const group = [];
    out.push({ group, givesArguments: true });
    new Parser(inner).list(group);
    return printed(inner);
  }
}

/**
 * The commands of a shell text, in order: `{ words, reads, writes, stdin }` for a simple command,
 * `{ group }` for a subshell, `{ group, givesArguments }` for a substitution, before the command it
 * is in. `isPiped` marks one whose output the next one reads. After a syntax error, the ones read
 * before it.
 */
export function parseShell(text) {
  const commands = [];
  try {
    new Parser(text).list(commands);
  } catch (error) {
    // RangeError: nested deeper than the stack. Neither is a reason to refuse a command.
    if (!(error instanceof Unterminated || error instanceof RangeError)) throw error;
  }
  return commands;
}

/**
 * Splits arguments into options and operands. `valued` lists the options that take a value (`-m x`,
 * `-mx`, `--message x`), `attached` the short ones that take it only when it is attached (`-uno`).
 * With `stopAtOperand`, everything from the first operand on is an operand: the shape of a program
 * that runs another one.
 */
export function parseArguments(args, { valued = [], attached = [], stopAtOperand = false } = {}) {
  const options = [];
  const operands = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') {
      operands.push(...args.slice(index + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      if (stopAtOperand) {
        operands.push(...args.slice(index));
        break;
      }
      operands.push(arg);
    } else if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      const name = equals < 0 ? arg : arg.slice(0, equals);
      let value = equals < 0 ? undefined : arg.slice(equals + 1);
      if (equals < 0 && valued.includes(name)) value = args[(index += 1)];
      options.push({ name, value });
    } else {
      for (let letter = 1; letter < arg.length; letter += 1) {
        const name = `-${arg[letter]}`;
        const rest = arg.slice(letter + 1);
        if (valued.includes(name)) {
          options.push({ name, value: rest || args[(index += 1)] });
          break;
        }
        options.push({
          name,
          value: attached.includes(name) ? rest : undefined,
        });
        if (attached.includes(name)) break;
      }
    }
  }
  return { options, operands };
}
