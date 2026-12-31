import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Brain, Check } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import ClinicAccessDemo from "@/components/landing/ClinicAccessDemo";
import { cn } from "@/lib/utils";

const SIGNUP_URL = "/login?cadastro=1";

const plans = [
  {
    name: "Essencial",
    desc: "Para quem atende sozinho",
    features: [
      "Até 30 pacientes",
      "Agenda e prontuário",
      "Portal do paciente",
      "Testes e registro de humor",
      "Suporte por e-mail",
    ],
  },
  {
    name: "Profissional",
    desc: "Para agenda cheia",
    features: [
      "Pacientes sem limite",
      "Assistente de IA para textos e arquivos",
      "Portal com a sua marca",
      "Terapia de casal",
      "Financeiro completo e cobranças",
    ],
  },
  {
    name: "Clínica",
    desc: "Até 3 profissionais",
    features: [
      "Tudo do Profissional",
      "Acesso por papel para a equipe",
      "Secretaria e financeiro com login próprio",
      "Repasse por profissional",
      "Relatórios da clínica inteira",
      "Suporte dedicado",
    ],
    note: "Mais de 3 profissionais? O valor é combinado com a nossa equipe.",
  },
];

const features = [
  ["Agenda", "Dia, semana e mês, sessões recorrentes, bloqueios e uma cor por profissional."],
  ["Pacientes", "Cadastro com link para o próprio paciente completar os dados."],
  ["Prontuário", "Só o autor edita. As anotações privadas aparecem apenas para ele."],
  ["Financeiro", "O que cada paciente deve, as despesas da clínica e a mensalidade cobrada sozinha todo mês."],
  ["Repasses", "Percentual, valor fixo ou os dois, calculado sobre o que foi recebido."],
  ["Terapia de casal", "Cadastro, agenda e prontuário próprios para o casal."],
  ["Testes", "Modelos prontos ou criados por você, enviados ao paciente pelo portal."],
  ["WhatsApp", "Conexão da agenda com os agentes do Whats Gleego."],
];

const faq = [
  {
    q: "Quem trabalha na secretaria consegue ler os prontuários?",
    a: "Não. A secretaria vê a agenda de todos, cadastra pacientes e cuida das cobranças. Prontuários e campos clínicos do cadastro não são enviados para esse login.",
  },
  {
    q: "Quem mais pode ler o que eu escrevo?",
    a: "Você, quem é dono da clínica e quem faz a sua supervisão, se houver. Eles apenas leem, e as leituras ficam registradas na auditoria. As anotações privadas só aparecem para você.",
  },
  {
    q: "O que acontece com o áudio da sessão online?",
    a: "Ele é usado para gerar a transcrição e apagado em seguida. O que fica é o texto, que você revisa antes de salvar.",
  },
  {
    q: "O paciente precisa baixar um aplicativo?",
    a: "Não. Ele entra por um link da sua clínica e, se quiser, adiciona o portal à tela inicial do celular.",
  },
  {
    q: "A inteligência artificial toma alguma decisão clínica?",
    a: "Não. Ela transcreve, resume e sugere um rascunho. Nada entra no prontuário sem a sua revisão.",
  },
  {
    q: "Preciso de cartão de crédito para testar?",
    a: "Não. Você cria a conta, escolhe um plano e usa durante o período de teste.",
  },
];

const messages = [
  { from: "patient", time: "14:07", text: "Oi, boa tarde! Consigo mudar minha sessão de quinta?" },
  { from: "clinic", time: "14:07", text: "Boa tarde, Paulo! Consegue sim. A Marina tem sexta às 10h ou às 16h. Qual fica melhor?" },
  { from: "patient", time: "14:09", text: "Sexta às 16h" },
  { from: "clinic", time: "14:09", text: "Pronto, ficou sexta às 16h." },
];

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lp-violet";

function SignupButton({ children, className, to = SIGNUP_URL }: { children: ReactNode; className?: string; to?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        "inline-flex min-h-[52px] items-center justify-center rounded-lg bg-lp-violet px-7 text-[17px] font-semibold text-white transition-[background-color,transform] duration-200 hover:bg-lp-violet-dark active:translate-y-0.5",
        focusRing,
        className,
      )}
    >
      {children}
    </Link>
  );
}

function Logo() {
  return (
    <span className="flex items-center gap-2 text-lg font-bold tracking-tight text-lp-ink">
      <Brain className="h-6 w-6 text-lp-violet" aria-hidden="true" />
      Psico Gleego
    </span>
  );
}

const h2 = "text-balance text-[2rem] font-bold leading-[1.1] tracking-[-0.025em] md:text-[2.75rem]";

export default function LandingPage() {
  const [showMobileCta, setShowMobileCta] = useState(false);
  const heroCta = useRef<HTMLDivElement>(null);

  // No celular, o botão fixo aparece quando o do topo sai da tela.
  useEffect(() => {
    if (!heroCta.current || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setShowMobileCta(!entry.isIntersecting));
    observer.observe(heroCta.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className="min-h-screen bg-white font-landing text-[17px] leading-7 text-lp-ink"
      style={{ "--font-display": "'Schibsted Grotesk', sans-serif" } as CSSProperties}
    >
      <header className="sticky top-0 z-40 border-b border-lp-line bg-white px-5">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between">
          <Link to="/" className={cn("rounded", focusRing)}><Logo /></Link>
          <nav aria-label="Seções" className="hidden gap-8 text-[15px] text-lp-soft lg:flex">
            <a href="#whatsapp" className="hover:text-lp-ink">WhatsApp</a>
            <a href="#sessao-online" className="hover:text-lp-ink">Sessão online</a>
            <a href="#recursos" className="hover:text-lp-ink">Recursos</a>
            <a href="#planos" className="hover:text-lp-ink">Planos</a>
            <a href="#duvidas" className="hover:text-lp-ink">Dúvidas</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/login" className={cn("flex min-h-[44px] items-center rounded-lg px-4 text-[15px] font-medium hover:bg-lp-mist", focusRing)}>
              Entrar
            </Link>
            <SignupButton className="hidden min-h-[44px] px-5 text-[15px] sm:inline-flex">Testar grátis</SignupButton>
          </div>
        </div>
      </header>

      <main>
        {/* Abertura: promessa e a agenda vista por cada papel */}
        <section className="px-5 pb-20 pt-12 md:pb-28 md:pt-16">
          <div className="mx-auto max-w-6xl">
            <div className="grid gap-6 lg:grid-cols-[1.45fr_1fr] lg:items-end lg:gap-14">
              <h1 className="text-balance text-[2.5rem] font-bold leading-[1.04] tracking-[-0.035em] sm:text-5xl md:text-[3.75rem]">
                A secretaria vê a agenda inteira. <span className="block">O prontuário, não.</span>
              </h1>
              <div>
                <p className="text-lg leading-8 text-lp-soft">
                  Agenda, prontuário, cobrança e portal do paciente para quem atende por conta própria ou em equipe.
                </p>
                <div ref={heroCta} className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
                  <SignupButton>Testar grátis</SignupButton>
                  <span className="text-[15px] text-lp-soft">Sem cartão de crédito</span>
                </div>
              </div>
            </div>
            <div className="mt-12 md:mt-16">
              <ClinicAccessDemo />
            </div>
          </div>
        </section>

        {/* Agenda conectada ao Whats Gleego: a situação do dia a dia */}
        <section id="whatsapp" className="scroll-mt-16 bg-lp-night px-5 py-20 text-white md:py-28">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-20">
            <div className="lg:py-6">
              <h2 className={h2}>São 14h07. Você está em sessão e o celular vibra.</h2>
              <p className="mt-6 max-w-lg text-lg leading-8 text-white/75">
                Conecte a agenda ao Whats Gleego. O agente de lá responde no WhatsApp da clínica, oferece os horários
                livres e já deixa a mudança na agenda.
              </p>
              <p className="mt-6 max-w-lg text-lg leading-8 text-white/75">
                Você escolhe em quais agendas ele pode marcar. Prontuário e dados clínicos ficam fora da conexão. O Whats
                Gleego é contratado à parte.
              </p>
            </div>

            <div className="grid grid-cols-[4.5rem_1fr] gap-x-4 sm:grid-cols-[6rem_1fr] sm:gap-x-6">
              <div className="flex flex-col rounded-lg bg-lp-sage p-2.5 text-lp-ink sm:p-3">
                <span className="text-sm font-semibold">14:00</span>
                <span className="my-auto text-[13px] leading-5 sm:text-[15px]">Sessão em curso</span>
                <span className="text-sm font-semibold">14:50</span>
              </div>
              <ul className="flex flex-col gap-3 py-6">
                {messages.map((m, i) => (
                  <li
                    key={i}
                    className={cn(
                      "max-w-[92%] rounded-lg px-4 py-3 text-base leading-6",
                      m.from === "patient" ? "self-start bg-white/10" : "self-end bg-white text-lp-ink",
                    )}
                  >
                    {m.text}
                    <span className={cn("ml-2 whitespace-nowrap text-[13px]", m.from === "patient" ? "text-white/65" : "text-lp-soft")}>
                      {m.time}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Sessão online: da fala ao registro */}
        <section id="sessao-online" className="scroll-mt-16 px-5 py-20 md:py-28">
          <div className="mx-auto max-w-6xl">
            <div className="max-w-3xl">
              <h2 className={h2}>Termine a sessão online com o rascunho do prontuário pronto</h2>
              <p className="mt-5 text-lg leading-8 text-lp-soft">
                Você atende pelo Google Meet ou pelo Zoom, como já faz. O sistema transcreve a conversa, separa os temas e
                apaga o áudio. Você corrige, completa e salva.
              </p>
            </div>

            <div className="mt-12 grid overflow-hidden rounded-lg border border-lp-line md:grid-cols-2">
              <div className="bg-lp-mist p-6 md:p-9">
                <h3 className="text-lg font-semibold">O que foi dito</h3>
                <div className="mt-5 space-y-4 text-lp-soft">
                  <p>
                    <span className="mr-3 text-sm tabular-nums">12:41</span>
                    então, essa semana eu <mark className="bg-lp-sun px-0.5 text-lp-ink">dormi melhor</mark>, acho que uns quatro dias
                    seguidos
                  </p>
                  <p>
                    <span className="mr-3 text-sm tabular-nums">12:58</span>
                    mas aí na sexta meu chefe pediu aquele relatório de novo e eu{" "}
                    <mark className="bg-lp-lilac px-0.5 text-lp-ink">não consegui falar que não dava</mark>
                  </p>
                  <p>
                    <span className="mr-3 text-sm tabular-nums">13:20</span>
                    fiquei até umas nove da noite e nem jantei
                  </p>
                </div>
              </div>
              <div className="border-t border-lp-line p-6 md:border-l md:border-t-0 md:p-9">
                <h3 className="text-lg font-semibold">O que chega para você revisar</h3>
                <dl className="mt-5 space-y-4">
                  <div>
                    <dt className="text-[15px] text-lp-soft">Evolução</dt>
                    <dd><mark className="bg-lp-sun px-0.5 text-lp-ink">Relata melhora do sono</mark>, com quatro noites seguidas.</dd>
                  </div>
                  <div>
                    <dt className="text-[15px] text-lp-soft">Temas</dt>
                    <dd><mark className="bg-lp-lilac px-0.5 text-lp-ink">Dificuldade em estabelecer limites</mark> no trabalho.</dd>
                  </div>
                  <div>
                    <dt className="text-[15px] text-lp-soft">Para a próxima sessão</dt>
                    <dd className="mt-1 rounded border border-dashed border-lp-soft/50 px-3 py-2 text-lp-soft">Você escreve aqui</dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </section>

        {/* Portal do paciente */}
        <section className="bg-lp-sage px-5 pt-20 md:pt-24">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1.1fr_1fr] lg:gap-20">
            <div className="lg:pb-24">
              <h2 className={h2}>Para o paciente, um link com o nome da sua clínica</h2>
              <p className="mt-5 max-w-xl text-lg leading-8">
                Ele abre no celular, sem baixar nada, e encontra o que costuma perguntar por mensagem.
              </p>
              <ul className="mt-8 max-w-xl divide-y divide-lp-ink/15 border-y border-lp-ink/15 text-lg">
                <li className="py-3">Quando é a próxima sessão e qual é o link</li>
                <li className="py-3">Quais horários estão livres para marcar</li>
                <li className="py-3">O que está pago e o que falta pagar</li>
                <li className="py-3">Testes, tarefas e registro de humor</li>
              </ul>
            </div>
            <div className="mx-auto w-full max-w-[340px] self-end rounded-t-[2rem] border-x-[10px] border-t-[10px] border-lp-ink bg-white px-5 pb-8 pt-7 text-base">
              <p className="text-[15px] text-lp-soft">Clínica Aroeira</p>
              <p className="text-2xl font-bold tracking-tight">Oi, Paulo</p>
              <div className="mt-5 rounded-lg bg-lp-violet p-4 text-white">
                <p className="text-[15px] text-white/85">Próxima sessão</p>
                <p className="text-xl font-semibold">Sexta, 16h</p>
                <p className="text-[15px] text-white/85">com Marina, online</p>
              </div>
              <div className="mt-5">
                <p className="font-semibold">Como foi o seu dia?</p>
                <div className="mt-2 grid grid-cols-5 gap-1.5" aria-hidden="true">
                  {["bg-lp-violet/80", "bg-lp-violet/50", "bg-lp-lilac", "bg-lp-sun", "bg-amber-300"].map((tone, i) => (
                    <span key={i} className={cn("h-10 rounded", tone, i === 3 && "ring-2 ring-lp-ink ring-offset-2")} />
                  ))}
                </div>
                <div className="mt-2 flex justify-between text-sm text-lp-soft"><span>Difícil</span><span>Ótimo</span></div>
              </div>
              <div className="mt-5 flex justify-between border-t border-lp-line pt-4">
                <span>Sessões de novembro</span><span className="font-semibold">Pago</span>
              </div>
            </div>
          </div>
        </section>

        {/* Recursos em lista */}
        <section id="recursos" className="scroll-mt-16 px-5 py-20 md:py-28">
          <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[1fr_2fr] lg:gap-16">
            <h2 className={cn(h2, "lg:sticky lg:top-28 lg:self-start")}>O resto da rotina também está aqui</h2>
            <dl className="border-t border-lp-ink">
              {features.map(([name, desc]) => (
                <div key={name} className="grid gap-1 border-b border-lp-line py-5 sm:grid-cols-[11rem_1fr] sm:gap-6">
                  <dt className="text-lg font-semibold">{name}</dt>
                  <dd className="text-lp-soft">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Planos */}
        <section id="planos" className="scroll-mt-16 bg-lp-mist px-5 py-20 md:py-28">
          <div className="mx-auto max-w-6xl">
            <h2 className={h2}>Planos</h2>
            <p className="mt-3 text-lg text-lp-soft">Teste antes de pagar, sem cartão de crédito.</p>

            <div className="mt-10 grid divide-y divide-lp-line overflow-hidden rounded-lg border border-lp-line bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
              {plans.map((plan) => (
                <div key={plan.name} className="flex flex-col p-6 lg:p-8">
                  <h3 className="text-xl font-semibold">{plan.name}</h3>
                  <p className="text-lp-soft">{plan.desc}</p>
                  <ul className="mt-7 space-y-2.5 text-base leading-6">
                    {plan.features.map((f) => (
                      <li key={f} className="flex gap-2.5">
                        <Check className="mt-0.5 h-5 w-5 shrink-0 text-lp-violet" aria-hidden="true" />{f}
                      </li>
                    ))}
                  </ul>
                  {plan.note && <p className="mt-5 text-[15px] leading-6 text-lp-soft">{plan.note}</p>}
                  <div className="mt-auto pt-8">
                    <SignupButton className="w-full px-4">Testar plano {plan.name}</SignupButton>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Dúvidas */}
        <section id="duvidas" className="scroll-mt-16 px-5 py-20 md:py-28">
          <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[1fr_2fr] lg:gap-16">
            <h2 className={h2}>Antes de confiar seus pacientes a um sistema</h2>
            <Accordion type="single" collapsible defaultValue="faq-0" className="border-t border-lp-ink">
              {faq.map((item, i) => (
                <AccordionItem key={item.q} value={`faq-${i}`} className="border-lp-line">
                  <AccordionTrigger className={cn("gap-4 py-5 text-left text-lg font-semibold hover:no-underline", focusRing)}>
                    {item.q}
                  </AccordionTrigger>
                  <AccordionContent className="max-w-2xl pb-6 text-[17px] leading-7 text-lp-soft">{item.a}</AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        </section>

        <section className="bg-lp-violet px-5 py-16 text-white md:py-20">
          <div className="mx-auto flex max-w-6xl flex-col gap-8 md:flex-row md:items-center md:justify-between">
            <h2 className={cn(h2, "max-w-2xl")}>Monte a agenda da próxima semana e veja se serve para você.</h2>
            <SignupButton className="shrink-0 bg-white text-lp-ink hover:bg-lp-lilac focus-visible:outline-white">Testar grátis</SignupButton>
          </div>
        </section>
      </main>

      <footer className="px-5 pb-28 pt-10 md:pb-10">
        <div className="mx-auto flex max-w-6xl flex-col gap-5 text-[15px] text-lp-soft md:flex-row md:items-center md:justify-between">
          <Logo />
          <nav aria-label="Rodapé" className="flex flex-wrap gap-x-6 gap-y-2">
            <a href="#recursos" className="hover:text-lp-ink">Recursos</a>
            <a href="#planos" className="hover:text-lp-ink">Planos</a>
            <a href="#duvidas" className="hover:text-lp-ink">Dúvidas</a>
            <Link to="/login" className="hover:text-lp-ink">Entrar</Link>
          </nav>
          <p>© {new Date().getFullYear()} Psico Gleego</p>
        </div>
      </footer>

      <div
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 border-t border-lp-line bg-white p-3 transition-transform duration-300 motion-reduce:transition-none md:hidden",
          showMobileCta ? "translate-y-0" : "invisible translate-y-full",
        )}
      >
        <SignupButton className="w-full">Testar grátis</SignupButton>
      </div>
    </div>
  );
}
