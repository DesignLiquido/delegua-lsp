import * as fs from 'fs';
import * as path from 'path';

import { expirarTudo } from '../fontes/analise/cache-analise';
import { criarAmbienteNode } from '../fontes/ambiente/ambiente-node';
import { limparCacheModulos } from '../fontes/analise/avaliador-sintatico-com-importacao';
import { executarAnalises } from '../fontes/analisador';
import { DocumentoLSPInterface } from '../fontes/interfaces/documento-lsp-interface';

/**
 * Teste de corpus: executa o pipeline real de diagnósticos sobre código Delégua
 * de projetos reais (ver `testes/corpus/README.md`) e compara o resultado com
 * `testes/corpus/esperado.json`, em que cada diagnóstico é classificado à mão
 * como `verdadeiro` ou `falso-positivo`.
 *
 * Qualquer diferença falha o teste: um falso positivo corrigido deve ser removido
 * de `esperado.json`, e um diagnóstico novo precisa ser classificado.
 * Para regravar o arquivo, preservando classificações existentes:
 *
 *     ATUALIZAR_CORPUS=1 yarn jest testes/corpus.test.ts
 */

type Classificacao = 'verdadeiro' | 'falso-positivo' | 'nao-classificado';

interface DiagnosticoEsperado {
    arquivo: string;
    linha: number;
    severidade: string;
    mensagem: string;
    classificacao: Classificacao;
    nota?: string;
}

const diretorioCorpus = path.join(__dirname, 'corpus');
const caminhoEsperado = path.join(diretorioCorpus, 'esperado.json');
const nomesSeveridade: Record<number, string> = { 1: 'erro', 2: 'aviso', 3: 'informacao', 4: 'dica' };

function listarArquivosDelegua(diretorio: string): string[] {
    const arquivos: string[] = [];
    for (const entrada of fs.readdirSync(diretorio, { withFileTypes: true })) {
        const caminho = path.join(diretorio, entrada.name);
        if (entrada.isDirectory()) {
            arquivos.push(...listarArquivosDelegua(caminho));
        } else if (entrada.name.endsWith('.delegua')) {
            arquivos.push(caminho);
        }
    }
    return arquivos.sort();
}

function chave(d: Omit<DiagnosticoEsperado, 'classificacao' | 'nota'>): string {
    return `${d.arquivo}:${d.linha} [${d.severidade}] ${d.mensagem}`;
}

async function analisarCorpus(): Promise<Omit<DiagnosticoEsperado, 'classificacao'>[]> {
    const ambiente = criarAmbienteNode();
    limparCacheModulos();
    const resultado: Omit<DiagnosticoEsperado, 'classificacao'>[] = [];
    for (const caminho of listarArquivosDelegua(diretorioCorpus)) {
        const texto = fs.readFileSync(caminho, 'utf8').replace(/\r\n/g, '\n');
        const relativo = path.relative(diretorioCorpus, caminho).split(path.sep).join('/');
        const documento: DocumentoLSPInterface = {
            uri: 'file:///' + caminho.split(path.sep).join('/'),
            nomeArquivo: caminho,
            texto,
            linhas: texto.split('\n'),
            versao: 1,
            languageId: caminho.endsWith('.teste.delegua') ? 'delegua-testes' : 'delegua',
        };
        const diagnosticos = await executarAnalises(documento, path.dirname(caminho), ambiente);
        for (const diagnostico of diagnosticos) {
            resultado.push({
                arquivo: relativo,
                linha: diagnostico.range.start.line + 1,
                severidade: nomesSeveridade[diagnostico.severity ?? 1],
                mensagem: diagnostico.message,
            });
        }
    }
    return resultado;
}

function contarPorChave(lista: { arquivo: string; linha: number; severidade: string; mensagem: string }[]): Map<string, number> {
    const contagem = new Map<string, number>();
    for (const item of lista) {
        const k = chave(item);
        contagem.set(k, (contagem.get(k) ?? 0) + 1);
    }
    return contagem;
}

describe('corpus de projetos reais', () => {
    beforeAll(() => {
        expirarTudo();
    });

    it('produz exatamente os diagnósticos classificados em esperado.json', async () => {
        const obtidos = await analisarCorpus();
        const esperados: DiagnosticoEsperado[] = fs.existsSync(caminhoEsperado)
            ? JSON.parse(fs.readFileSync(caminhoEsperado, 'utf8'))
            : [];

        if (process.env.ATUALIZAR_CORPUS) {
            const classificacoes = new Map<string, DiagnosticoEsperado[]>();
            for (const esperado of esperados) {
                const k = chave(esperado);
                classificacoes.set(k, [...(classificacoes.get(k) ?? []), esperado]);
            }
            const novos: DiagnosticoEsperado[] = obtidos.map((obtido) => {
                const anterior = classificacoes.get(chave(obtido))?.shift();
                return {
                    ...obtido,
                    classificacao: anterior?.classificacao ?? 'nao-classificado',
                    ...(anterior?.nota ? { nota: anterior.nota } : {}),
                };
            });
            fs.writeFileSync(caminhoEsperado, JSON.stringify(novos, null, 4) + '\n');
            return;
        }

        const contagemObtidos = contarPorChave(obtidos);
        const contagemEsperados = contarPorChave(esperados);
        const naoEsperados: string[] = [];
        const ausentes: string[] = [];
        for (const [k, n] of contagemObtidos) {
            for (let i = contagemEsperados.get(k) ?? 0; i < n; i++) naoEsperados.push(k);
        }
        for (const [k, n] of contagemEsperados) {
            for (let i = contagemObtidos.get(k) ?? 0; i < n; i++) ausentes.push(k);
        }

        const totalFalsosPositivos = esperados.filter((e) => e.classificacao === 'falso-positivo').length;
        console.log(
            `Corpus: ${obtidos.length} diagnósticos, ${totalFalsosPositivos} falsos positivos conhecidos.`
        );

        expect({ naoEsperados, ausentes }).toEqual({ naoEsperados: [], ausentes: [] });
        expect(esperados.filter((e) => e.classificacao === 'nao-classificado').map(chave)).toEqual([]);
    }, 120000);
});
