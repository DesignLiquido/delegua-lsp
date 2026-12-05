import { Declaracao } from '@designliquido/delegua/declaracoes';
import { AvaliadorSintaticoInterface, LexadorInterface, SimboloInterface } from '@designliquido/delegua/interfaces';
import { AnalisadorSemanticoInterface } from '@designliquido/delegua/interfaces/analisador-semantico-interface';

import { AmbienteLSPInterface } from './ambiente-lsp-interface';
import { DocumentoLSPInterface } from './documento-lsp-interface';

/**
 * Lexador, avaliador sintático e analisador semântico de um dialeto.
 */
export interface AnalisadoresDialetoInterface {
    lexador: LexadorInterface<SimboloInterface>;
    avaliadorSintatico: AvaliadorSintaticoInterface<SimboloInterface, Declaracao>;
    analisadorSemantico?: AnalisadorSemanticoInterface;
}

/**
 * Cria os analisadores de um dialeto para um documento. `ambiente` é o mesmo
 * passado a `executarAnalises`, quando houver.
 */
export type FabricaAnalisadoresDialeto = (
    documento: DocumentoLSPInterface,
    ambiente?: AmbienteLSPInterface
) => AnalisadoresDialetoInterface | Promise<AnalisadoresDialetoInterface>;

/**
 * Opções para quem incorpora o pipeline de análise (por exemplo, a extensão
 * do VSCode), mantendo um único caminho de formatação, filtragem e cache de
 * diagnósticos.
 */
export interface OpcoesAnaliseInterface {
    /**
     * Substitui os analisadores padrão de um dialeto, pela extensão do arquivo
     * (`delegua`, `pitugues`, etc.).
     */
    fabricas?: { [extensao: string]: FabricaAnalisadoresDialeto };
    /**
     * Chave sob a qual as definições de tipos do documento são registradas no
     * cache de definições. Padrão: `<chaveWorkspace>::normal`. Uma função é
     * chamada depois da fábrica de analisadores, que pode ter determinado o
     * contexto do documento.
     */
    chaveDefinicoes?: string | (() => string);
}
