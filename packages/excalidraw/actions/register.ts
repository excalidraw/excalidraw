import type { Action, BuiltinActionName } from "./types";

export let actions: readonly Action[] = [];

export const register = <
  TData extends any,
  // built-in actions only: their names are type-checked
  T extends Action<TData> & { name: BuiltinActionName } = Action<TData> & {
    name: BuiltinActionName;
  },
>(
  action: T,
) => {
  actions = actions.concat(action);
  return action as T & {
    keyTest?: unknown extends T["keyTest"] ? never : T["keyTest"];
  };
};
