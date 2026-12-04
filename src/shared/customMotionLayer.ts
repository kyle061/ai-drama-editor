import {
  parse, type CallExpression, type Expression, type MemberExpression,
  type Node, type Statement, type ModuleDeclaration,
} from "acorn";

import { canvasOverlayClock } from "./canvasOverlayClock.js";

export interface CustomFrameOutput {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  rotateDeg: number;
  text?: string;
}

type FrameParams = Pick<CustomFrameOutput, "x" | "y" | "scale"> & { text: string };
type Scalar = number | boolean | string | null | undefined;
type Result = Partial<Record<keyof CustomFrameOutput, Scalar>>;
type FrameState = { values: Map<string, Scalar>; params: FrameParams };
type ExpressionFn<T = Scalar> = (state: FrameState) => T;
type Compilation = { ok: true; frame: ExpressionFn<Result> } | { ok: false; error: string };

export const MAX_CUSTOM_MOTION_CODE = 2000;
const MAX_VALUE_LENGTH = 2048;
const inputs = ["t", "duration", "progress"];
const paramKeys = ["x", "y", "scale", "text"] as const;
const outputKeys = ["x", "y", "scale", "opacity", "rotateDeg", "text"] as const;
const mathConstants = new Map([
  ["PI", Math.PI], ["E", Math.E], ["SQRT2", Math.SQRT2],
  ["LN2", Math.LN2], ["LN10", Math.LN10], ["LOG2E", Math.LOG2E], ["LOG10E", Math.LOG10E],
]);
const mathFunctions = new Map<string, (...args: number[]) => number>([
  ["abs", Math.abs], ["acos", Math.acos], ["asin", Math.asin], ["atan", Math.atan],
  ["atan2", Math.atan2], ["ceil", Math.ceil], ["cos", Math.cos], ["exp", Math.exp],
  ["floor", Math.floor], ["hypot", Math.hypot], ["log", Math.log],
  ["min", Math.min], ["max", Math.max], ["pow", Math.pow],
  ["round", Math.round], ["sign", Math.sign], ["sin", Math.sin], ["sqrt", Math.sqrt],
  ["tan", Math.tan], ["trunc", Math.trunc],
]);
const comparable = (value: Scalar) => typeof value === "string" ? value : Number(value);
const binary = new Map<string, (left: Scalar, right: Scalar) => Scalar>([
  ["+", (a, b) => typeof a === "string" || typeof b === "string"
    ? (String(a) + String(b)).slice(0, MAX_VALUE_LENGTH) : Number(a) + Number(b)],
  ["-", (a, b) => Number(a) - Number(b)],
  ["*", (a, b) => Number(a) * Number(b)],
  ["/", (a, b) => Number(a) / Number(b)],
  ["%", (a, b) => Number(a) % Number(b)],
  ["**", (a, b) => Number(a) ** Number(b)],
  ["<", (a, b) => comparable(a) < comparable(b)],
  [">", (a, b) => comparable(a) > comparable(b)],
  ["<=", (a, b) => comparable(a) <= comparable(b)],
  [">=", (a, b) => comparable(a) >= comparable(b)],
  ["===", (a, b) => a === b],
  ["!==", (a, b) => a !== b],
  ["==", (a, b) => a == b],
  ["!=", (a, b) => a != b],
]);
const compiled = new Map<string, Compilation>();

function invalid(node: Node, message: string): never {
  throw new Error(`第 ${node.loc?.start.line ?? 1} 行 · ${message}`);
}

function memberKey(node: MemberExpression) {
  if (node.optional) invalid(node, "请直接读取受支持的属性。");
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.computed && node.property.type === "Literal" && typeof node.property.value === "string") {
    return node.property.value;
  }
  return invalid(node, "只能用属性名或固定字符串读取属性。");
}

function compileCall(node: CallExpression, names: ReadonlySet<string>): ExpressionFn {
  if (node.optional) return invalid(node, "请直接调用受支持的函数。");
  const args = node.arguments.map((argument) => {
    if (argument.type === "SpreadElement") return invalid(argument, "请逐个传入固定参数。");
    return compileScalar(argument, names);
  });
  if (node.callee.type === "Identifier" && args.length === 1) {
    if (node.callee.name === "Number") return (state) => Number(args[0](state));
    if (node.callee.name === "String") return (state) => String(args[0](state));
  }
  if (node.callee.type === "MemberExpression") {
    const target = node.callee.object;
    const method = memberKey(node.callee);
    if (target.type === "Identifier" && target.name === "Math") {
      const fn = mathFunctions.get(method);
      if (!fn) return invalid(node, "请使用固定的 Math 运算，例如 sin、min 或 pow。");
      return (state) => fn(...args.map((arg) => Number(arg(state))));
    }
    if (method === "toFixed" && target.type !== "Super" && args.length <= 1) {
      const receiver = compileScalar(target, names);
      return (state) => {
        const digits = Number(args[0]?.(state) ?? 0);
        return Number(receiver(state)).toFixed(Number.isFinite(digits) ? Math.max(0, Math.min(20, digits)) : 0);
      };
    }
  }
  return invalid(node, "只可调用固定的 Math 运算、Number、String 和数值的 toFixed。");
}

function compileScalar(node: Expression, names: ReadonlySet<string>): ExpressionFn {
  switch (node.type) {
    case "Literal": {
      const value = node.value;
      if (value === null || typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
        return () => value;
      }
      break;
    }
    case "Identifier": {
      const { name } = node;
      if (names.has(name)) return ({ values }) => values.get(name);
      return invalid(node, `找不到「${name}」。可使用 t、duration、progress 和已声明的变量。`);
    }
    case "MemberExpression": {
      const key = memberKey(node);
      if (node.object.type === "Identifier" && node.object.name === "params") {
        const field = paramKeys.find((name) => key === name);
        if (field) return ({ params }) => params[field];
      }
      if (node.object.type === "Identifier" && node.object.name === "Math" && mathConstants.has(key)) {
        const value = mathConstants.get(key);
        return () => value;
      }
      return invalid(node, "可读取 params.x、params.y、params.scale、params.text 及固定的 Math 常量。");
    }
    case "UnaryExpression": {
      const operand = compileScalar(node.argument, names);
      if (node.operator === "+") return (state) => Number(operand(state));
      if (node.operator === "-") return (state) => -Number(operand(state));
      if (node.operator === "!") return (state) => !operand(state);
      break;
    }
    case "BinaryExpression": {
      const operator = binary.get(node.operator);
      if (!operator || node.left.type === "PrivateIdentifier") break;
      const left = compileScalar(node.left, names);
      const right = compileScalar(node.right, names);
      return (state) => operator(left(state), right(state));
    }
    case "LogicalExpression": {
      const left = compileScalar(node.left, names);
      const right = compileScalar(node.right, names);
      if (node.operator === "&&") return (state) => left(state) && right(state);
      if (node.operator === "||") return (state) => left(state) || right(state);
      return (state) => left(state) ?? right(state);
    }
    case "ConditionalExpression": {
      const test = compileScalar(node.test, names);
      const yes = compileScalar(node.consequent, names);
      const no = compileScalar(node.alternate, names);
      return (state) => test(state) ? yes(state) : no(state);
    }
    case "TemplateLiteral": {
      const parts = node.quasis.map((part) => part.value.cooked ?? "");
      const values = node.expressions.map((expression) => compileScalar(expression, names));
      return (state) => values.reduce((text, value, i) =>
        (text + String(value(state)) + parts[i + 1]).slice(0, MAX_VALUE_LENGTH), parts[0]);
    }
    case "CallExpression": return compileCall(node, names);
    default: break;
  }
  return invalid(node, "此处可以使用数字、文字、算术或条件表达式。");
}

function compileOutput(node: Expression, names: ReadonlySet<string>): ExpressionFn<Result> {
  if (node.type === "ConditionalExpression") {
    const test = compileScalar(node.test, names);
    const yes = compileOutput(node.consequent, names);
    const no = compileOutput(node.alternate, names);
    return (state) => test(state) ? yes(state) : no(state);
  }
  if (node.type !== "ObjectExpression") {
    return invalid(node, "请返回包含 x、y、scale、opacity、rotateDeg 或 text 的对象。");
  }
  const seen = new Set<string>();
  const fields = node.properties.map((property) => {
    if (property.type !== "Property" || property.computed || property.method || property.kind !== "init") {
      return invalid(property, "输出对象只接受固定属性。");
    }
    const name = property.key.type === "Identifier" ? property.key.name :
      property.key.type === "Literal" ? property.key.value : undefined;
    const field = outputKeys.find((key) => name === key);
    if (!field || seen.has(field)) return invalid(property, "输出对象包含未知或重复的属性。");
    seen.add(field);
    return [field, compileScalar(property.value, names)] as const;
  });
  return (state) => Object.fromEntries(fields.map(([field, value]) => [field, value(state)]));
}

function compileBody(body: Array<Statement | ModuleDeclaration>, root: Node): ExpressionFn<Result> {
  const names = new Set(inputs);
  const bindings: Array<[string, ExpressionFn]> = [];
  for (const [index, statement] of body.entries()) {
    if (statement.type === "ReturnStatement" && statement.argument && index === body.length - 1) {
      const output = compileOutput(statement.argument, names);
      return (state) => {
        for (const [name, value] of bindings) state.values.set(name, value(state));
        return output(state);
      };
    }
    if (statement.type !== "VariableDeclaration" || statement.kind === "var") {
      return invalid(statement, "请先用 const 或 let 声明变量，再用 return 返回一帧。");
    }
    for (const declaration of statement.declarations) {
      if (declaration.id.type !== "Identifier" || !declaration.init) {
        return invalid(declaration, "变量需要固定名称和初始值。");
      }
      const name = declaration.id.name;
      if (names.has(name) || ["params", "Math", "String", "Number"].includes(name)) {
        return invalid(declaration, "变量名称已被使用。");
      }
      bindings.push([name, compileScalar(declaration.init, names)]);
      names.add(name);
    }
  }
  return invalid(root, "请用 return 返回一帧的属性。");
}

function compileFrame(code: string): ExpressionFn<Result> {
  const options = { ecmaVersion: 2022, locations: true, allowReturnOutsideFunction: true } as const;
  let expression: Expression | undefined;
  try {
    const wrapped = parse("(" + code.trimEnd().replace(/;$/, "") + "\n)", options);
    const statement = wrapped.body[0];
    if (wrapped.body.length === 1 && statement.type === "ExpressionStatement") expression = statement.expression;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const program = expression ? undefined : parse(code, options);
  const first = program?.body[0];
  const fn = expression?.type === "ArrowFunctionExpression" || expression?.type === "FunctionExpression"
    ? expression : program?.body.length === 1 && first?.type === "FunctionDeclaration" ? first : undefined;
  if (fn) {
    const parameters = new Set<string>();
    if (fn.async || fn.generator || (fn.id && fn.id.name !== "frame")) {
      return invalid(fn, "请使用同步的 frame 函数。");
    }
    for (const parameter of fn.params) {
      if (parameter.type !== "Identifier" || ![...inputs, "params"].includes(parameter.name) || parameters.has(parameter.name)) {
        return invalid(parameter, "frame 参数可使用 t、params、duration 和 progress。");
      }
      parameters.add(parameter.name);
    }
    return fn.body.type === "BlockStatement"
      ? compileBody(fn.body.body, fn)
      : compileOutput(fn.body, new Set(inputs));
  }
  if (expression) return compileOutput(expression, new Set(inputs));
  if (program) return compileBody(program.body, program);
  throw new Error("请返回一帧的属性。");
}

function compile(code: string): Compilation {
  if (code.length > MAX_CUSTOM_MOTION_CODE) {
    return { ok: false, error: "动效代码最多 2000 个字符。" };
  }
  const cached = compiled.get(code);
  if (cached) return cached;
  let result: Compilation;
  try {
    result = { ok: true, frame: code.trim() ? compileFrame(code) : () => ({}) };
  } catch (error) {
    const location = error instanceof SyntaxError && "loc" in error ? error.loc : undefined;
    const line = location && typeof location === "object" && "line" in location ? location.line : undefined;
    result = { ok: false, error: typeof line === "number" ? `第 ${line} 行 · 检查括号、标点和 return。` :
      error instanceof Error ? error.message : "无法读取动效代码。" };
  }
  if (compiled.size >= 128) {
    const oldest = compiled.keys().next().value;
    if (oldest !== undefined) compiled.delete(oldest);
  }
  compiled.set(code, result);
  return result;
}

export function customMotionCodeError(code: string): string | undefined {
  const result = compile(code);
  return result.ok ? undefined : result.error;
}

// Evaluate only operations compiled from the supported syntax. Never run the source as JavaScript.
export function evaluateCustomMotionFrame(
  code: string, t: number, duration: number, params: FrameParams,
): { ok: true; value: CustomFrameOutput } | { ok: false; error: string } {
  const result = compile(code);
  if (!result.ok) return result;
  const progress = duration > 0 ? Math.max(0, Math.min(1, t / duration)) : 0;
  const frame = result.frame({ values: new Map([["t", t], ["duration", duration], ["progress", progress]]), params });
  const num = (value: Scalar, fallback: number, min: number, max: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    ok: true,
    value: {
      x: num(frame.x, params.x, 0, 100),
      y: num(frame.y, params.y, 0, 100),
      scale: num(frame.scale, params.scale, 0.2, 4),
      opacity: num(frame.opacity, 1, 0, 1),
      rotateDeg: num(frame.rotateDeg, 0, -360, 360),
      text: typeof frame.text === "string" ? frame.text.slice(0, 160) : params.text,
    },
  };
}

export function evaluateCustomMotionLayer(
  overlay: FrameParams & {
    type: string; code?: string; start: number; end: number;
    animationInSec?: number; animationDurationSec?: number;
  },
  time: number,
) {
  if (overlay.type !== "customCode" || !overlay.code?.trim()) return undefined;
  const clock = canvasOverlayClock(overlay, time);
  return evaluateCustomMotionFrame(overlay.code, clock.time, clock.duration, overlay);
}

export const DEFAULT_CUSTOM_MOTION_CODE = `const ease = 1 - Math.pow(1 - Math.min(1, progress * 2.4), 3);
return {
  x: params.x,
  y: params.y + (1 - ease) * 8,
  scale: params.scale * (0.88 + 0.12 * ease),
  opacity: ease,
  rotateDeg: Math.sin(t * 2.5) * 1.5,
  text: params.text,
};`;
