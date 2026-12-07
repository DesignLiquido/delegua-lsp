import { AmbienteLSPInterface } from '../interfaces/ambiente-lsp-interface';
import { definicoesModulosLlvm } from './copias/llvm';
import { definicoesModulosNode } from './copias/node';
import { DefinicaoModulo, DefinicoesModulosInterface, VERSAO_FORMATO_DEFINICOES_MODULOS } from './tipos';

/** Pacote npm que publica as definições de cada realização. */
export const PACOTES_REALIZACOES: { [realizacao: string]: string } = {
    llvm: '@designliquido/delegua-llvm',
    node: '@designliquido/delegua-node',
};

/** Cópias mantidas pelo delegua-lsp, usadas quando o projeto não tem o pacote da realização. */
export const COPIAS_DEFINICOES_MODULOS: { [realizacao: string]: DefinicoesModulosInterface } = {
    llvm: definicoesModulosLlvm,
    node: definicoesModulosNode,
};

/** De onde vieram as definições de uma realização. */
export type OrigemDefinicoesModulos = 'configurada' | 'projeto' | 'copia';

export interface DefinicoesRealizacaoInterface {
    realizacao: string;
    definicoes: DefinicoesModulosInterface;
    origem: OrigemDefinicoesModulos;
    /** Arquivo lido, quando as definições não vêm da cópia. */
    caminho?: string;
}

/** Módulo de biblioteca encontrado nas definições de uma realização. */
export interface ModuloBibliotecaInterface {
    nome: string;
    realizacao: string;
    definicao: DefinicaoModulo;
}

export function definicoesValidas(valor: any): valor is DefinicoesModulosInterface {
    return (
        Boolean(valor) &&
        valor.versaoFormato === VERSAO_FORMATO_DEFINICOES_MODULOS &&
        typeof valor.modulos === 'object' &&
        valor.modulos !== null
    );
}

/** Tempo durante o qual uma busca de definições é reaproveitada entre análises. */
const VALIDADE_CACHE_MS = 30_000;
const cacheDefinicoes = new Map<string, { valor: DefinicoesRealizacaoInterface | undefined; expiraEm: number }>();

export function limparCacheDefinicoesModulos(): void {
    cacheDefinicoes.clear();
}

async function lerJson(ambiente: AmbienteLSPInterface, caminho: string): Promise<any> {
    try {
        const texto = await ambiente.sistemaArquivos.lerArquivoTexto(caminho);
        return texto === undefined ? undefined : JSON.parse(texto);
    } catch {
        return undefined;
    }
}

/**
 * Procura `node_modules/<pacote>/package.json` subindo a partir do diretório e lê o arquivo
 * indicado em `delegua.definicoesModulos`.
 */
async function lerDefinicoesDoProjeto(
    ambiente: AmbienteLSPInterface,
    diretorioInicial: string,
    pacote: string
): Promise<{ definicoes: DefinicoesModulosInterface; caminho: string } | undefined> {
    const { caminhos } = ambiente;
    let diretorio = diretorioInicial;
    for (let nivel = 0; nivel < 64; nivel++) {
        const diretorioPacote = caminhos.juntar(diretorio, 'node_modules', pacote);
        const manifesto = await lerJson(ambiente, caminhos.juntar(diretorioPacote, 'package.json'));
        const relativo = manifesto?.delegua?.definicoesModulos;
        if (typeof relativo === 'string') {
            const caminho = caminhos.normalizar(caminhos.juntar(diretorioPacote, relativo));
            const definicoes = await lerJson(ambiente, caminho);
            if (definicoesValidas(definicoes)) {
                return { definicoes, caminho };
            }
        }
        const pai = caminhos.dirname(diretorio);
        if (!pai || pai === diretorio) {
            break;
        }
        diretorio = pai;
    }
    return undefined;
}

/**
 * Definições de módulos de uma realização, na ordem: arquivo configurado no editor, pacote da
 * realização instalado no projeto (`node_modules`), cópia mantida pelo delegua-lsp.
 * @param diretorioInicial Diretório do arquivo analisado, de onde a busca em `node_modules` parte.
 */
export async function carregarDefinicoesRealizacao(
    ambiente: AmbienteLSPInterface,
    diretorioInicial: string | undefined,
    realizacao: string,
    caminhoConfigurado?: string
): Promise<DefinicoesRealizacaoInterface | undefined> {
    const chave = `${realizacao}|${diretorioInicial ?? ''}|${caminhoConfigurado ?? ''}`;
    const emCache = cacheDefinicoes.get(chave);
    if (emCache && emCache.expiraEm > Date.now()) {
        return emCache.valor;
    }

    let valor: DefinicoesRealizacaoInterface | undefined;
    if (caminhoConfigurado) {
        const definicoes = await lerJson(ambiente, caminhoConfigurado);
        if (definicoesValidas(definicoes)) {
            valor = { realizacao, definicoes, origem: 'configurada', caminho: caminhoConfigurado };
        }
    }
    const pacote = PACOTES_REALIZACOES[realizacao];
    if (!valor && pacote && diretorioInicial) {
        const doProjeto = await lerDefinicoesDoProjeto(ambiente, diretorioInicial, pacote);
        if (doProjeto) {
            valor = { realizacao, definicoes: doProjeto.definicoes, origem: 'projeto', caminho: doProjeto.caminho };
        }
    }
    if (!valor && COPIAS_DEFINICOES_MODULOS[realizacao]) {
        valor = { realizacao, definicoes: COPIAS_DEFINICOES_MODULOS[realizacao], origem: 'copia' };
    }

    cacheDefinicoes.set(chave, { valor, expiraEm: Date.now() + VALIDADE_CACHE_MS });
    return valor;
}

/**
 * Módulo de biblioteca nas definições da primeira realização, na ordem dada, que o tem.
 * @param realizacoes Realizações em ordem de precedência.
 * @param caminhosConfigurados Arquivo de definições configurado para cada realização, se houver.
 */
export async function localizarModuloBiblioteca(
    ambiente: AmbienteLSPInterface,
    diretorioInicial: string | undefined,
    nome: string,
    realizacoes: string[],
    caminhosConfigurados?: { [realizacao: string]: string }
): Promise<ModuloBibliotecaInterface | undefined> {
    for (const realizacao of realizacoes) {
        const carregadas = await carregarDefinicoesRealizacao(
            ambiente,
            diretorioInicial,
            realizacao,
            caminhosConfigurados?.[realizacao]
        );
        const definicao = carregadas?.definicoes.modulos[nome];
        if (definicao && Object.prototype.hasOwnProperty.call(carregadas!.definicoes.modulos, nome)) {
            return { nome, realizacao, definicao };
        }
    }
    return undefined;
}
