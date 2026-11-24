"use client";

import { useState } from "react";
import { GUARDIAN_IMG_BASE, type Guardian } from "./guardians";

/** Um Guardião da Coleção Origem na tela de acesso. Se a imagem não carregar (site fora do ar), some sem deixar buraco. */
export function GuardianArt({ g }: { g: Guardian }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <figure className="auth-guardian">
      {/* eslint-disable-next-line @next/next/no-img-element -- imagem do site da marca, outro domínio */}
      <img src={`${GUARDIAN_IMG_BASE}${g.file}.png`} alt={`${g.name}, ${g.title}`} onError={() => setFailed(true)} decoding="async" />
      <figcaption><b>{g.name}</b><span>{g.title} · {g.ref}</span></figcaption>
    </figure>
  );
}
