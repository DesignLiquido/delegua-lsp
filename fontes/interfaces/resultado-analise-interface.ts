import { Declaracao } from "@designliquido/delegua";
import { RetornoAnalisadorSemanticoInterface, RetornoAvaliadorSintaticoInterface, RetornoLexadorInterface, SimboloInterface } from "@designliquido/delegua/interfaces";

/** Módulo de arquivo ou pacote representado por um nome local no código. */
export interface ModuloImportadoInterface {
    caminhoAbsoluto: string;
    declaracoes: Declaracao[];
}

export interface ResultadoAnaliseInterface {
    lexador: RetornoLexadorInterface<SimboloInterface>;
    avaliadorSintatico: RetornoAvaliadorSintaticoInterface<Declaracao>;
    analisadorSemantico: RetornoAnalisadorSemanticoInterface;
    declaracoesPreCarregadas?: any[];
    /**
     * Módulos pelo nome local que os representa: `importar tudo como m de "pacote"`
     * e `var m = importar("pacote")`.
     */
    modulosImportados?: { [nomeLocal: string]: ModuloImportadoInterface };
}
