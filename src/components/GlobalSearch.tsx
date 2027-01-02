import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, User } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { pacientesApi, type Patient } from "@/lib/api";
import { canOpen, findPage, menuFor } from "@/lib/navigation";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Busca do topo: pacientes que a pessoa pode ver e telas do menu dela. */
export default function GlobalSearch() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  const [selected, setSelected] = useState("");
  const seesPatients = canOpen(findPage("/pacientes")!, user?.role);
  const seesRecords = canOpen(findPage("/prontuarios")!, user?.role);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const { data: patients = [], isFetching, isError } = useQuery({
    queryKey: ["global-search", term],
    queryFn: async () => {
      const res = await pacientesApi.list({ search: term });
      return ((Array.isArray(res) ? res : res.data) as Patient[]).slice(0, 8);
    },
    enabled: open && seesPatients && term.length >= 2,
  });

  // Só mostra quando a busca termina, para o Enter abrir sempre o primeiro da lista.
  const typed = text.trim();
  const searching = typed.length >= 2 && (term !== typed || isFetching);
  const ready = typed.length >= 2 && !searching;
  const shown = ready ? patients : [];
  const pages = menuFor(user?.role).flatMap((g) => g.items).flatMap((i) => i.pages)
    .filter((p) => ready && plain(p.label).includes(plain(typed)));
  const first = shown[0]?.id || pages[0]?.path || "";
  useEffect(() => setSelected(first), [first]);
  const go = (path: string) => {
    setOpen(false);
    setText("");
    navigate(path);
  };
  const empty = typed.length < 2
    ? "Digite pelo menos 2 letras"
    : searching ? "Buscando..." : isError ? "Não foi possível buscar agora" : "Nada encontrado";
  const label = seesPatients ? "Buscar paciente ou tela" : "Buscar tela";

  return (
    <>
      <Button variant="outline" aria-label={label} onClick={() => setOpen(true)} className="w-10 justify-center px-0 font-normal text-muted-foreground sm:w-72 sm:justify-start sm:px-3">
        <Search className="h-4 w-4 sm:mr-2" /><span className="hidden sm:inline">{label}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="top-[20%] translate-y-0 overflow-hidden p-0">
          <DialogTitle className="sr-only">{label}</DialogTitle>
          <DialogDescription className="sr-only">Use as setas para escolher e Enter para abrir</DialogDescription>
          <Command shouldFilter={false} value={selected} onValueChange={setSelected}>
            <CommandInput value={text} onValueChange={setText} placeholder={seesPatients ? "Nome, CPF ou e-mail do paciente" : "Nome da tela"} />
            <CommandList>
              {shown.length > 0 && (
                <CommandGroup heading="Pacientes">
                  {shown.map((p) => (
                    <CommandItem key={p.id} value={p.id} onSelect={() => go(seesRecords ? `/prontuarios?patientId=${p.id}` : `/pacientes?busca=${encodeURIComponent(p.name)}`)}>
                      <User className="mr-2 h-4 w-4 text-muted-foreground" />
                      <span className="truncate">{p.name}</span>
                      {p.status === "inactive" && <span className="ml-auto text-xs text-muted-foreground">Arquivado</span>}
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {pages.length > 0 && (
                <CommandGroup heading="Telas">
                  {pages.map((p) => <CommandItem key={p.path} value={p.path} onSelect={() => go(p.path)}>{p.label}</CommandItem>)}
                </CommandGroup>
              )}
              {shown.length + pages.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
