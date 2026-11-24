/** Coleção Origem: imagens oficiais recortadas (fundo transparente, contorno branco), servidas pelo site da marca. */
export const GUARDIAN_IMG_BASE = "https://osguardioesdapalavra.com.br/midia/";

export const GUARDIANS = [
  { file: "noe", name: "Noé", title: "Guardião da Obediência", ref: "Gênesis 6:22" },
  { file: "abraao", name: "Abraão", title: "Guardião da Fé", ref: "Hebreus 11:8" },
  { file: "moises", name: "Moisés", title: "Guardião da Libertação", ref: "Êxodo 14:13" },
  { file: "sansao", name: "Sansão", title: "Guardião da Força", ref: "Juízes 16:28" },
  { file: "davi", name: "Davi", title: "Guardião da Coragem", ref: "1 Samuel 17:45" },
  { file: "salomao", name: "Salomão", title: "Guardião da Sabedoria", ref: "1 Reis 3:9" },
  { file: "jonas", name: "Jonas", title: "Guardião do Recomeço", ref: "Jonas 3:1" },
  { file: "baleia", name: "Baleia de Jonas", title: "Companheira da Segunda Chance", ref: "Jonas 1:17" },
  { file: "daniel", name: "Daniel", title: "Guardião da Fidelidade", ref: "Daniel 6:10" },
  { file: "leao", name: "Leão da Cova", title: "Companheiro da Proteção", ref: "Daniel 6:22" },
  { file: "ester", name: "Ester", title: "Guardiã do Propósito", ref: "Ester 4:14" },
  { file: "maria", name: "Maria", title: "Guardiã da Devoção", ref: "Lucas 1:38" },
  { file: "jesus", name: "Jesus", title: "O Centro da História", ref: "João 1:1" },
  { file: "pedro", name: "Pedro", title: "Guardião do Chamado", ref: "Mateus 4:19" },
  { file: "paulo", name: "Paulo", title: "Guardião da Missão", ref: "2 Timóteo 4:7" },
] as const;

export type Guardian = (typeof GUARDIANS)[number];

/** Sorteia um Guardião (cada acesso à tela de entrada mostra um). */
export const pickGuardian = (): Guardian => GUARDIANS[Math.floor(Math.random() * GUARDIANS.length)];
