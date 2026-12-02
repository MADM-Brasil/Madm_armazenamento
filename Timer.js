import { atualizar as colaboradores } from "./colaboradores.js";
import { atualizar as comercial } from "./metricas_comercial.js";
import { atualizar as discadora } from "./metricas_discadora.js";
import { atualizar as extractBD } from "../bd/Extract_bd.js";

const HORA_MS = 60 * 60 * 1_000;
const DIA_MS = 24 * HORA_MS;

async function atualizar(nome, funcao) {
  try {
    await funcao();
    console.log(`[timer] ${nome} atualizado com sucesso`);
    return true;
  } catch (erro) {
    console.error(`[timer] erro ao atualizar ${nome}:`, erro.message);
    return false;
  }
}

async function atualizarRestante() {
  await atualizar("metricas_comercial", comercial);
  await atualizar("metricas_discadora", discadora);
  await atualizar("extractBD", extractBD);
}

const aguardar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function iniciarTimer() {
  let ultimaAtualizacaoColaboradores = 0;
  if (await atualizar("colaboradores", colaboradores)) {
    ultimaAtualizacaoColaboradores = Date.now();
  }
  await atualizarRestante();

  console.log("[timer] atualizações restantes: a cada 1 hora; colaboradores: a cada 24 horas");

  while (true) {
    await aguardar(HORA_MS);
    await atualizarRestante();

    if (Date.now() - ultimaAtualizacaoColaboradores >= DIA_MS) {
      if (await atualizar("colaboradores", colaboradores)) {
        ultimaAtualizacaoColaboradores = Date.now();
      }
    }
  }
}
