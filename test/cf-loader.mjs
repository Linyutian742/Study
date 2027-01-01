/* 把 `cloudflare:workers` 解析到本地 shim，使等价环境加载的 Worker 源码
   与部署到 CF 的 src/index.js 完全一致（不再靠注入全局对象掩盖差异）。 */
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'cloudflare:workers') {
    return { url: new URL('./do-shim.mjs', import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
