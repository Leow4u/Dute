import type { ApiRequest, ApiResponse, createApiHandler } from "./handler.js";

/** O probe testa a instância HTTP. Os clientes e as rotas de negócio só são
 * inicializados quando chega uma requisição que precisa deles. */
export function createApiGateway(project: string) {
  let api: ReturnType<typeof createApiHandler>;
  return async (request: ApiRequest): Promise<ApiResponse> => {
    if (project === "dute-homolog" && request.path === "/api/health/warm"
        && (request.method === "GET" || request.method === "HEAD")) {
      return { status: 200, body: { ok: true } };
    }

    if (!api) {
      const [{ createApiHandler }, { getFirestore }] = await Promise.all([
        import("./handler.js"),
        import("firebase-admin/firestore"),
      ]);
      api = createApiHandler(getFirestore(), project, async (token) => {
        const { getAuth } = await import("firebase-admin/auth");
        return getAuth().verifyIdToken(token, true);
      });
    }
    return api(request);
  };
}
