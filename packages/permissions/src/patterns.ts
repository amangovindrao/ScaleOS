export function matchesPermissionPattern(pattern: string, key: string): boolean {
  if (pattern === '*') {
    return true;
  }
  if (pattern.startsWith('*.')) {
    return key.endsWith(pattern.slice(1));
  }
  if (pattern.endsWith('.*')) {
    return key.startsWith(pattern.slice(0, -1));
  }
  return pattern === key;
}
