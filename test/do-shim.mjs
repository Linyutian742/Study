/* 本地等价环境：模拟 cloudflare:workers 导出的 DurableObject 基类。
   只用于自测，不参与 wrangler 打包，也不含任何凭证。 */
export class DurableObject {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }
}
