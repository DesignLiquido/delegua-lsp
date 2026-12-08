import { AnalisadorSemantico } from '@designliquido/delegua/analisador-semantico';
import { Lexador, LexadorPitugues } from '@designliquido/delegua/lexador';
import { AvaliadorSintatico, AvaliadorSintaticoPitugues } from '@designliquido/delegua/avaliador-sintatico';
import { AnalisadorSemanticoPitugues } from '@designliquido/delegua/analisador-semantico/dialetos';
import { SimboloInterface } from '@designliquido/delegua/interfaces';
import { Classe, Declaracao } from '@designliquido/delegua/declaracoes';
import { cyrb53 } from '@designliquido/delegua';
import { Diagnostic } from 'vscode-languageserver-types';

import { LexadorBirl } from '@designliquido/birl/lexador';
import { AvaliadorSintaticoBirl } from '@designliquido/birl/avaliador-sintatico';
import { AnalisadorSemanticoBirl } from '@designliquido/birl/analisador-semantico';

import { LexadorMapler } from '@designliquido/mapler/lexador';
import { AvaliadorSintaticoMapler } from '@designliquido/mapler/avaliador-sintatico';
import { AnalisadorSemanticoMapler } from '@designliquido/mapler/analisador-semantico';

import { LexadorPotigol } from '@designliquido/potigol/lexador';
import { AvaliadorSintaticoPotigol } from '@designliquido/potigol/avaliador-sintatico';
import { AnalisadorSemanticoPotigol } from '@designliquido/potigol/analisador-semantico';

import { LexadorPortugolStudio } from '@designliquido/portugol-studio/lexador';
import { AvaliadorSintaticoPortugolStudio } from '@designliquido/portugol-studio/avaliador-sintatico';
import { AnalisadorSemanticoPortugolStudio } from '@designliquido/portugol-studio/analisador-semantico';

import { LexadorVisuAlg, AvaliadorSintaticoVisuAlg, AnalisadorSemanticoVisuAlg } from '@designliquido/visualg';

import { AnalisadorSemanticoTestes } from './analise/analisador-semantico-testes';
import {
    AvaliadorSintaticoComImportacao,
    criarContextoImportacao,
    uriParaCaminho,
} from './analise/avaliador-sintatico-com-importacao';
import { definirResultado, obterDiagnosticos, obterResultado, obterResultadoValido } from './analise/cache-analise';
import { definirDefinicoes } from './analise/cache-definicoes';
import {
    calcularIntervalosComErroSintatico,
    filtrarDiagnosticosSemanticosAposErroSintatico,
    formatarDiagnosticosAnaliseSemantica,
    formatarDiagnosticosAvaliacaoSintatica,
} from './analise/diagnosticos';
import { AmbienteLSPInterface } from './interfaces/ambiente-lsp-interface';
import { DocumentoLSPInterface } from './interfaces/documento-lsp-interface';
import {
    AnalisadoresDialetoInterface,
    FabricaAnalisadoresDialeto,
    OpcoesAnaliseInterface,
} from './interfaces/opcoes-analise-interface';
import { ResultadoAnaliseInterface } from './interfaces/resultado-analise-interface';
import { obterExtensao } from './utilitarios/documento';

export const EXTENSOES_SUPORTADAS = ['alg', 'birl', 'delegua', 'mapler', 'pitu', 'pitugues', 'por', 'poti', 'potigol', 'visualg'];

/**
 * Classes que o interpretador define em tempo de execução, sem declaração em
 * código. São registradas como marcadores sem membros, para que possam ser
 * usadas como superclasses mesmo com versões do núcleo que não as conhecem;
 * versões que as conhecem mantêm os membros nativos.
 */
export function criarClassesNativasDelegua(): Classe[] {
    return ['Excecao'].map(nomeClasse => new Classe(
        {
            tipo: 'IDENTIFICADOR',
            lexema: nomeClasse,
            literal: null,
            linha: 0,
            hashArquivo: -1,
        } as SimboloInterface,
        [],
        []
    ));
}

/** Analisadores padrão de cada dialeto. */
const fabricasPadrao: { [extensao: string]: FabricaAnalisadoresDialeto } = {
    birl: () => ({
        lexador: new LexadorBirl(),
        avaliadorSintatico: new AvaliadorSintaticoBirl(),
        analisadorSemantico: new AnalisadorSemanticoBirl(),
    }),
    mapler: () => ({
        lexador: new LexadorMapler(),
        avaliadorSintatico: new AvaliadorSintaticoMapler(),
        analisadorSemantico: new AnalisadorSemanticoMapler(),
    }),
    delegua: (documento, ambiente) => ({
        lexador: new Lexador(),
        // Com acesso a arquivos, as importações são resolvidas e os nomes
        // importados recebem seus tipos; sem ele, são tratados como `qualquer`.
        avaliadorSintatico: ambiente
            ? new AvaliadorSintaticoComImportacao(criarContextoImportacao(ambiente), uriParaCaminho(documento.uri))
            : new AvaliadorSintatico(),
        analisadorSemantico: new AnalisadorSemantico(),
    }),
    pitugues: () => ({
        lexador: new LexadorPitugues(),
        avaliadorSintatico: new AvaliadorSintaticoPitugues(),
        analisadorSemantico: new AnalisadorSemanticoPitugues(),
    }),
    potigol: () => ({
        lexador: new LexadorPotigol(),
        avaliadorSintatico: new AvaliadorSintaticoPotigol(),
        analisadorSemantico: new AnalisadorSemanticoPotigol(),
    }),
    visualg: () => ({
        lexador: new LexadorVisuAlg(),
        avaliadorSintatico: new AvaliadorSintaticoVisuAlg(),
        analisadorSemantico: new AnalisadorSemanticoVisuAlg(),
    }),
    por: () => ({
        lexador: new LexadorPortugolStudio(),
        avaliadorSintatico: new AvaliadorSintaticoPortugolStudio(),
        analisadorSemantico: new AnalisadorSemanticoPortugolStudio(),
    }),
};

const aliasesExtensao: { [extensao: string]: string } = {
    pitu: 'pitugues',
    poti: 'potigol',
    alg: 'visualg',
};

/** Extensão canônica de um dialeto (`pitu` → `pitugues`, `alg` → `visualg`, etc.). */
export function extensaoCanonica(extensao: string): string {
    return aliasesExtensao[extensao] ?? extensao;
}

/**
 * Executa análise léxica, sintática e semântica em um documento LSP.
 * Armazena o resultado no cache e retorna diagnósticos LSP para publicação.
 *
 * É o único pipeline de diagnósticos: o servidor LSP e a extensão do VSCode o
 * usam, a extensão por meio de `opcoes.fabricas` para seus avaliadores próprios.
 */
export async function executarAnalises(
    documento: DocumentoLSPInterface,
    chaveWorkspace: string,
    ambiente?: AmbienteLSPInterface,
    opcoes: OpcoesAnaliseInterface = {}
): Promise<Diagnostic[]> {
    const extensaoArquivo = obterExtensao(documento);

    if (!EXTENSOES_SUPORTADAS.includes(extensaoArquivo)) {
        return [];
    }

    const uriDocumento = documento.uri;
    const textoDocumento = documento.texto;
    const hashConteudo = cyrb53(textoDocumento);

    const resultadoEmCache = obterResultadoValido(uriDocumento, {
        versaoDocumento: documento.versao,
        hashConteudo,
    });

    if (resultadoEmCache) {
        return obterDiagnosticos(uriDocumento) || [];
    }

    const extensao = extensaoCanonica(extensaoArquivo);
    const fabrica = opcoes.fabricas?.[extensao] ?? opcoes.fabricas?.[extensaoArquivo] ?? fabricasPadrao[extensao];
    if (!fabrica) {
        return [];
    }

    const analisadores: AnalisadoresDialetoInterface = await fabrica(documento, ambiente);
    const { lexador, avaliadorSintatico } = analisadores;
    let analisadorSemantico = analisadores.analisadorSemantico;
    const ehArquivoDeTestes = documento.languageId === 'delegua-testes';
    if (ehArquivoDeTestes) {
        analisadorSemantico = new AnalisadorSemanticoTestes();
    }

    let declaracoesPreCarregadas: Declaracao[] = [];
    let dependenciasArquivos: string[] = [];
    let modulosImportados: ResultadoAnaliseInterface['modulosImportados'];
    let bibliotecasImportadas: ResultadoAnaliseInterface['bibliotecasImportadas'];

    const linhas = textoDocumento.split('\n').map(l => l + '\0');
    const hashArquivo = cyrb53(uriDocumento);
    const resultadoLexador = lexador.mapear(linhas, hashArquivo);
    let listaOcorrencias: Diagnostic[] = [];

    const resultadoAvaliadorSintatico = await avaliadorSintatico.analisar(resultadoLexador, hashArquivo);

    if (avaliadorSintatico instanceof AvaliadorSintatico) {
        const tiposDefinidos = (avaliadorSintatico as any).tiposDefinidosEmCodigo ?? {};
        declaracoesPreCarregadas = Object.values(tiposDefinidos) as Declaracao[];

        (analisadorSemantico as any)?.registrarClassesExternas?.([
            ...criarClassesNativasDelegua(),
            ...declaracoesPreCarregadas.filter(d => d instanceof Classe),
        ]);

        if (declaracoesPreCarregadas.length > 0) {
            // Definições de tipos para completude, documentação e definição.
            definirDefinicoes(
                (typeof opcoes.chaveDefinicoes === 'function' ? opcoes.chaveDefinicoes() : opcoes.chaveDefinicoes)
                    ?? `${chaveWorkspace}::normal`,
                { ...tiposDefinidos }
            );

            dependenciasArquivos = declaracoesPreCarregadas
                .map((d: any) => d?.caminhoArquivoDefinicao)
                .filter(Boolean) as string[];
        }

        if (avaliadorSintatico instanceof AvaliadorSintaticoComImportacao) {
            dependenciasArquivos = [...dependenciasArquivos, ...avaliadorSintatico.obterArquivosLidos().keys()];
            modulosImportados = avaliadorSintatico.obterModulosImportados();
            bibliotecasImportadas = avaliadorSintatico.obterBibliotecasImportadas();
            // Funções, variáveis e constantes importadas também têm documentação e definição.
            const jaPresentes = new Set(declaracoesPreCarregadas);
            declaracoesPreCarregadas = [
                ...declaracoesPreCarregadas,
                ...avaliadorSintatico.obterDeclaracoesImportadas().filter(d => !jaPresentes.has(d)),
            ];
        }
        dependenciasArquivos = Array.from(new Set(dependenciasArquivos));
    }

    let resultadoAnalisadorSemantico: any = { diagnosticos: [] };

    try {
        const errosSintaticos: any[] = resultadoAvaliadorSintatico?.erros ?? [];
        // Em arquivos de teste, erros sintáticos decorrem de não ser possível
        // resolver estaticamente `importar { ... } de "testes"`.
        if (errosSintaticos.length && !ehArquivoDeTestes) {
            listaOcorrencias = listaOcorrencias.concat(
                formatarDiagnosticosAvaliacaoSintatica(
                    errosSintaticos,
                    documento.linhas,
                    hashArquivo
                )
            );
        }

        if (analisadorSemantico !== undefined) {
            try {
                resultadoAnalisadorSemantico = await analisadorSemantico.analisar(resultadoAvaliadorSintatico.declaracoes);
                let diagnosticosSemanticos: any[] = resultadoAnalisadorSemantico?.diagnosticos ?? [];
                if (errosSintaticos.length) {
                    diagnosticosSemanticos = filtrarDiagnosticosSemanticosAposErroSintatico(
                        diagnosticosSemanticos,
                        calcularIntervalosComErroSintatico(errosSintaticos, resultadoAvaliadorSintatico.declaracoes)
                    );
                }
                listaOcorrencias = listaOcorrencias.concat(
                    formatarDiagnosticosAnaliseSemantica(diagnosticosSemanticos, documento.linhas, hashArquivo)
                );
            } catch (erro: any) {
                resultadoAnalisadorSemantico = { diagnosticos: [] };
                console.error(`Erro ao executar análise semântica para extensão ${extensaoArquivo}:`, erro);
            }
        }
    } catch (erro: any) {
        console.error(`Erro ao formatar diagnósticos para extensão ${extensaoArquivo}:`, erro);
    }

    definirResultado(uriDocumento, {
        lexador: resultadoLexador,
        avaliadorSintatico: resultadoAvaliadorSintatico,
        analisadorSemantico: resultadoAnalisadorSemantico,
        declaracoesPreCarregadas,
        modulosImportados,
        bibliotecasImportadas,
    }, {
        versaoDocumento: documento.versao,
        hashConteudo,
        diagnosticos: listaOcorrencias,
        dependenciasArquivos,
    });

    return listaOcorrencias;
}

/**
 * Devolve o resultado da análise do documento, analisando-o se ele não estiver
 * na cache. Os resultados expiram (`TEMPO_VIDA_PADRAO_CACHE_ANALISE_MS`): sem
 * isto, um documento aberto há muito tempo sem edições ficaria sem documentação,
 * definição e completude.
 * @returns O resultado da análise e, se o documento foi analisado agora, os
 *          diagnósticos produzidos, para que quem chama possa publicá-los.
 */
export async function garantirResultadoAnalise(
    documento: DocumentoLSPInterface,
    chaveWorkspace: string,
    ambiente?: AmbienteLSPInterface,
    opcoes: OpcoesAnaliseInterface = {}
): Promise<{ resultado: ResultadoAnaliseInterface | undefined; diagnosticos?: Diagnostic[] }> {
    const resultado = obterResultado(documento.uri);
    if (resultado) {
        return { resultado };
    }
    const diagnosticos = await executarAnalises(documento, chaveWorkspace, ambiente, opcoes);
    return { resultado: obterResultado(documento.uri), diagnosticos };
}
