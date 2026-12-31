"use client";

import { useState } from "react";
import { createProspectAction, createTaskAction, registerVisitAction, setStageAction, setTaskStatusAction } from "@/app/actions/crm";
import { ActionForm, Field, SelectField, Submit } from "@/app/ui/forms";
import { Modal } from "@/app/ui/modal";
import { toast } from "@/app/ui/toast";
import type { FormState } from "@/server/web/form";

/** Avisa aqui mesmo: ao salvar, o item pode sair da lista (ou mudar de coluna) e o formulário desmonta antes de avisar. */
const announce = (fn: (s: FormState, f: FormData) => Promise<FormState>) => async (s: FormState, f: FormData) => {
  const r = await fn(s, f);
  if (r?.ok) toast(r.message ?? "Feito.");
  return r;
};
const visitAct = announce(registerVisitAction);
const taskStatusAct = announce(setTaskStatusAction);
const stageAct = announce(setStageAction);

const RESULTS: [string, string, string][] = [
  ["pediu", "Pediu", "✅"], ["vai_pedir", "Vai pedir", "🤝"], ["relacionamento", "Só conversa", "💬"], ["ausente", "Não encontrei", "🚪"], ["sem_interesse", "Sem interesse", "✋"],
];
const NEXT: [string, string][] = [["", "Sem próxima ação"], ["1", "Amanhã"], ["3", "Em 3 dias"], ["7", "Em 7 dias"], ["15", "Em 15 dias"], ["30", "Em 30 dias"]];
const DEFAULT_NEXT: Record<string, string> = { pediu: "15", vai_pedir: "3", relacionamento: "15", ausente: "3", sem_interesse: "" };

/** Foto do celular fica com ~1600 px antes de subir (chega rápido mesmo com sinal fraco e cabe nos 4 MB). */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 600_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.8));
    return blob ? new File([blob], "caixa.jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}

/** Registrar visita/contato em segundos: resultado num toque, contagem no balcão, foto, nota (pode ditar) e próxima ação. */
export function VisitDialog({ customerId, name, label = "Registrar", className = "btn btn-primary btn-sm", prospect = false }: {
  customerId: string; name: string; label?: string; className?: string; prospect?: boolean;
}) {
  return (
    <Modal title={`Registrar · ${name}`} trigger={label} triggerClass={className} size="md">
      <VisitForm customerId={customerId} prospect={prospect} />
    </Modal>
  );
}

function VisitForm({ customerId, prospect }: { customerId: string; prospect: boolean }) {
  const [result, setResult] = useState("");
  const [next, setNext] = useState("");
  const [photoName, setPhotoName] = useState("");
  return (
    <ActionForm action={visitAct} silent className="form visit-form">
      <input type="hidden" name="customerId" value={customerId} />
      <div className="seg-tabs" role="radiogroup" aria-label="Como foi o contato">
        {[["visita", "📍 Visita"], ["whatsapp", "💬 WhatsApp"], ["ligacao", "📞 Ligação"]].map(([v, l], i) => (
          <label key={v} className="seg-radio"><input type="radio" name="channel" value={v} defaultChecked={i === 0} /><span>{l}</span></label>
        ))}
      </div>
      <fieldset className="result-pick">
        <legend>Resultado</legend>
        {RESULTS.map(([v, l, icon]) => (
          <label key={v} className={`result-opt ${result === v ? "on" : ""}`}>
            <input type="radio" name="result" value={v} checked={result === v}
              onChange={() => { setResult(v); setNext(DEFAULT_NEXT[v]); }} />
            <span aria-hidden>{icon}</span>{l}
          </label>
        ))}
      </fieldset>
      {!prospect && (
        <Field name="packsLeft" label="Pacotinhos que sobraram no balcão" inputMode="numeric" placeholder="ex.: 6"
          help="Conte o que tem na caixa expositora agora. É isso que mostra o giro real do ponto." />
      )}
      <div className="field">
        <label>Foto da caixa no balcão (opcional)</label>
        <label className="btn btn-ghost btn-sm photo-btn">
          📷 {photoName || "Tirar ou escolher foto"}
          <input type="file" name="photo" accept="image/*" capture="environment" hidden
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              if (!f) { setPhotoName(""); return; }
              const small = await shrink(f);
              if (small !== f) { const dt = new DataTransfer(); dt.items.add(small); e.currentTarget.files = dt.files; }
              setPhotoName(`foto pronta (${Math.round(small.size / 1024)} KB)`);
            }} />
        </label>
      </div>
      <div className="field">
        <label htmlFor="v-note">O que aconteceu</label>
        <textarea id="v-note" name="note" rows={3} placeholder="Escreva ou toque no microfone do teclado para ditar." maxLength={2000} />
      </div>
      <div className="grid grid-2">
        <div className="field">
          <label htmlFor="v-next">Próxima ação</label>
          <select id="v-next" name="nextInDays" value={next} onChange={(e) => setNext(e.target.value)}>
            {NEXT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        {next !== "" && <Field name="nextTitle" label="O quê" placeholder="(se vazio, sugiro pelo resultado)" maxLength={200} />}
      </div>
      <label className="row small" style={{ gap: 6, alignItems: "center" }}>
        <input type="checkbox" name="closeOpen" defaultChecked style={{ width: 16, height: 16 }} /> Dar como feitas as tarefas de hoje deste ponto
      </label>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}><Submit pendingText="Registrando…">Registrar</Submit></div>
    </ActionForm>
  );
}

export function TaskDialog({ customerId, today }: { customerId: string; today: string }) {
  return (
    <Modal title="Nova tarefa" trigger="+ Tarefa">
      <ActionForm action={createTaskAction}>
        <input type="hidden" name="customerId" value={customerId} />
        <Field name="title" label="O que fazer" required maxLength={200} placeholder="ex.: levar 2 caixas na quinta" />
        <Field name="dueOn" label="Quando" type="date" defaultValue={today} required />
        <div className="row" style={{ justifyContent: "flex-end" }}><Submit>Criar</Submit></div>
      </ActionForm>
    </Modal>
  );
}

export function TaskDone({ id }: { id: string }) {
  return (
    <span className="row" style={{ gap: 4 }}>
      <ActionForm action={taskStatusAct} silent className="inline-form">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="feita" />
        <Submit className="btn btn-ghost btn-sm" pendingText="…">✓ Feito</Submit>
      </ActionForm>
      <ActionForm action={taskStatusAct} silent className="inline-form" confirm="Cancelar esta tarefa?">
        <input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="cancelada" />
        <Submit className="btn btn-ghost btn-sm" pendingText="…">Cancelar</Submit>
      </ActionForm>
    </span>
  );
}

const STAGE_OPTS = [{ value: "lista", label: "Na lista" }, { value: "contato", label: "Em contato" }, { value: "amostra", label: "Amostra / visita" },
  { value: "negociando", label: "Negociando" }, { value: "perdido", label: "Perdido" }];

export function StageForm({ id, stage }: { id: string; stage: string | null }) {
  const [s, setS] = useState(stage ?? "lista");
  return (
    <ActionForm action={stageAct} silent className="form stage-form">
      <input type="hidden" name="id" value={id} />
      <div className="field"><label htmlFor={`st-${id}`}>Etapa</label>
        <select id={`st-${id}`} name="stage" value={s} onChange={(e) => setS(e.target.value)}>
          {STAGE_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></div>
      {s === "perdido" && <Field name="lostReason" label="Por que perdeu?" required maxLength={300} placeholder="ex.: não trabalha com brinquedo" />}
      <Submit className="btn btn-ghost btn-sm">Salvar etapa</Submit>
    </ActionForm>
  );
}

export function ProspectDialog({ segments, autoOpen = false }: { segments: string[]; autoOpen?: number | false }) {
  return (
    <Modal title="Novo prospect" trigger="+ Prospect" triggerClass="btn btn-accent" size="md" autoOpen={autoOpen}>
      <ActionForm action={createProspectAction}>
        <Field name="name" label="Nome da loja" required maxLength={160} placeholder="ex.: Livraria Shalom" />
        <div className="grid grid-2">
          <SelectField name="segment" label="Tipo de ponto" options={[{ value: "", label: "Escolha…" }, ...segments.map((s) => ({ value: s, label: s }))]} />
          <SelectField name="stage" label="Etapa" options={STAGE_OPTS.filter((o) => o.value !== "perdido")} />
        </div>
        <div className="grid grid-2">
          <Field name="contactName" label="Quem atende / decide" maxLength={120} />
          <Field name="whatsapp" label="WhatsApp" inputMode="tel" placeholder="(47) 9…" maxLength={30} />
        </div>
        <div className="grid grid-2">
          <Field name="street" label="Rua" maxLength={160} />
          <Field name="number" label="Número" maxLength={20} />
        </div>
        <div className="grid grid-2">
          <Field name="district" label="Bairro" maxLength={80} />
          <Field name="city" label="Cidade" maxLength={80} placeholder="ex.: Joinville" />
        </div>
        <Field name="uf" label="UF" maxLength={2} defaultValue="SC" />
        <div className="field"><label htmlFor="p-notes">Observações</label><textarea id="p-notes" name="notes" rows={2} maxLength={1000} /></div>
        <div className="row" style={{ justifyContent: "flex-end" }}><Submit>Adicionar</Submit></div>
      </ActionForm>
    </Modal>
  );
}
