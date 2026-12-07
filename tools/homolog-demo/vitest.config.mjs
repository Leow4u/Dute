// As suítes de seed, fixtures e emulador usam node:test.
export default {
  test: {
    include: ["verificar.test.mjs"],
    // O processo do verificador já tem um prazo de 15 s para consultar o emulador.
    testTimeout: 20_000,
  },
};
