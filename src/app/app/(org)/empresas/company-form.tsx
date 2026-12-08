import { Field, SelectField } from "@/app/ui/forms";
import { UFS } from "@/server/lib/documentos";

export const REGIMES = [
  { value: "nao_definido", label: "Ainda não definido" },
  { value: "mei", label: "MEI" },
  { value: "simples_nacional", label: "Simples Nacional" },
  { value: "lucro_presumido", label: "Lucro Presumido" },
  { value: "lucro_real", label: "Lucro Real" },
];

type C = { legalName?: string; tradeName?: string | null; cnpj?: string | null; taxRegime?: string;
  stateReg?: string | null; city?: string | null; uf?: string | null; pixKey?: string | null };

export function CompanyFields({ c = {} }: { c?: C }) {
  return (
    <>
      <div className="grid grid-2">
        <Field name="legalName" label="Razão social" required defaultValue={c.legalName} />
        <Field name="tradeName" label="Nome fantasia" defaultValue={c.tradeName ?? ""} />
      </div>
      <div className="grid grid-3">
        <Field name="cnpj" label="CNPJ" defaultValue={c.cnpj ?? ""} placeholder="00.000.000/0000-00"
          help="Aceita o formato alfanumérico." />
        <SelectField name="taxRegime" label="Regime tributário" options={REGIMES} defaultValue={c.taxRegime ?? "nao_definido"}
          help="Confirme com o contador." />
        <Field name="stateReg" label="Inscrição estadual" defaultValue={c.stateReg ?? ""} />
      </div>
      <div className="grid grid-2">
        <Field name="city" label="Cidade" defaultValue={c.city ?? ""} />
        <SelectField name="uf" label="UF" defaultValue={c.uf ?? ""}
          options={[{ value: "", label: "—" }, ...UFS.map((u) => ({ value: u, label: u }))]} />
      </div>
      <Field name="pixKey" label="Chave Pix para receber" defaultValue={c.pixKey ?? ""} placeholder="CNPJ, e-mail, telefone ou chave aleatória"
        help="Vai no e-mail do lojista que escolhe Pix no Portal do Lojista." />
    </>
  );
}
