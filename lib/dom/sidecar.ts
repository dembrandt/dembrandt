const sidecars = new WeakMap<object, string>();

export function attachDom(result: object, yaml: string): void {
  sidecars.set(result, yaml);
}

export function takeDom(result: object): string | undefined {
  const yaml = sidecars.get(result);
  sidecars.delete(result);
  return yaml;
}

export function readDom(result: object): string | undefined {
  return sidecars.get(result);
}
