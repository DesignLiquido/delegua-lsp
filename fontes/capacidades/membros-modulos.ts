import { Classe, Const, Declaracao, FuncaoDeclaracao, InterfaceDeclaracao, Var } from '@designliquido/delegua/declaracoes';

import { ModuloBibliotecaInterface } from '../definicoes-modulos/leitor';
import { DefinicaoMembroModulo } from '../definicoes-modulos/tipos';
import { ModuloImportadoInterface, ResultadoAnaliseInterface } from '../interfaces/resultado-analise-interface';

/** Declarações de um módulo que podem ser usadas por quem o importa. */
export function membrosDoModulo(modulo: ModuloImportadoInterface): Declaracao[] {
    return modulo.declaracoes.filter(
        (declaracao) =>
            (declaracao instanceof Classe ||
                declaracao instanceof InterfaceDeclaracao ||
                declaracao instanceof FuncaoDeclaracao ||
                declaracao instanceof Var ||
                declaracao instanceof Const) &&
            Boolean((declaracao as any).simbolo?.lexema)
    );
}

/**
 * Nome do receptor de um acesso a membro (`m.membro` → `m`).
 * @param textoAntesMembro Texto da linha até o início do nome do membro (ou até o cursor, após o `.`).
 */
export function nomeDoReceptor(textoAntesMembro: string): string | undefined {
    return textoAntesMembro.match(/(^|[^_a-zA-Z0-9.])([_a-zA-Z][_a-zA-Z0-9]*)\s*\.\s*$/)?.[2];
}

function entrada<T>(mapa: { [nome: string]: T } | undefined, nome: string | undefined): T | undefined {
    return mapa && nome !== undefined && Object.prototype.hasOwnProperty.call(mapa, nome) ? mapa[nome] : undefined;
}

/**
 * Módulo do receptor de um acesso a membro (`m.membro`), quando `m` é o nome local
 * de um módulo de arquivo ou pacote.
 * @param resultado Resultado da análise do documento.
 * @param textoAntesMembro Texto da linha até o início do nome do membro (ou até o cursor, após o `.`).
 */
export function moduloDoReceptor(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string
): ModuloImportadoInterface | undefined {
    return entrada(resultado?.modulosImportados, nomeDoReceptor(textoAntesMembro));
}

/** Membro `palavra` do módulo do receptor, se houver. */
export function localizarMembroModulo(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string,
    palavra: string
): Declaracao | undefined {
    const modulo = moduloDoReceptor(resultado, textoAntesMembro);
    return modulo && membrosDoModulo(modulo).find((declaracao) => (declaracao as any).simbolo.lexema === palavra);
}

/**
 * Biblioteca do receptor de um acesso a membro (`rede.membro`), quando `rede` é o nome local
 * de uma biblioteca com definições publicadas (`importar("rede")`).
 */
export function bibliotecaDoReceptor(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string
): ModuloBibliotecaInterface | undefined {
    return entrada(resultado?.bibliotecasImportadas, nomeDoReceptor(textoAntesMembro));
}

/** Biblioteca representada por um nome local (`rede`, em `var rede = importar("rede")`). */
export function bibliotecaPorNomeLocal(
    resultado: ResultadoAnaliseInterface | undefined,
    nomeLocal: string
): ModuloBibliotecaInterface | undefined {
    return entrada(resultado?.bibliotecasImportadas, nomeLocal);
}

/** Assinatura de um membro de biblioteca: `nome(argumento: tipo, ...): retorno`, ou `nome: tipo` para valores. */
export function assinaturaMembroBiblioteca(nome: string, membro: DefinicaoMembroModulo): string {
    if (membro.ehValor) {
        return `${nome}: ${membro.tipoRetorno}`;
    }
    const argumentos = membro.argumentos
        .map((argumento) => `${argumento.nome}${argumento.obrigatorio === false ? '?' : ''}: ${argumento.tipo}`)
        .join(', ');
    return `${nome}(${argumentos}): ${membro.tipoRetorno}`;
}

/** Descrição de um membro de biblioteca para documentação e completude. */
export interface DescricaoMembroBibliotecaInterface {
    tipo: 'funcao' | 'valor' | 'classe';
    nome: string;
    /** Assinatura em Delégua, para um bloco de código. */
    assinatura: string;
    documentacao?: string;
}

/** Membros (funções, valores e classes) de uma biblioteca. */
export function membrosDaBiblioteca(biblioteca: ModuloBibliotecaInterface): DescricaoMembroBibliotecaInterface[] {
    const descricoes: DescricaoMembroBibliotecaInterface[] = [];
    for (const [nome, membro] of Object.entries(biblioteca.definicao.membros)) {
        descricoes.push({
            tipo: membro.ehValor ? 'valor' : 'funcao',
            nome,
            assinatura: assinaturaMembroBiblioteca(nome, membro),
            documentacao: membro.documentacao,
        });
    }
    for (const [nome, classe] of Object.entries(biblioteca.definicao.classes ?? {})) {
        const linhas = [
            ...Object.entries(classe.propriedades ?? {}).map(([propriedade, dados]) => `    ${propriedade}: ${dados.tipo}`),
            ...Object.entries(classe.metodos).map(([metodo, dados]) => `    ${assinaturaMembroBiblioteca(metodo, dados)}`),
        ];
        descricoes.push({
            tipo: 'classe',
            nome,
            assinatura: linhas.length ? `classe ${nome} {\n${linhas.join('\n')}\n}` : `classe ${nome}`,
            documentacao: classe.documentacao,
        });
    }
    return descricoes;
}

/** Membro `palavra` da biblioteca do receptor, se houver. */
export function localizarMembroBiblioteca(
    resultado: ResultadoAnaliseInterface | undefined,
    textoAntesMembro: string,
    palavra: string
): { biblioteca: ModuloBibliotecaInterface; membro: DescricaoMembroBibliotecaInterface } | undefined {
    const biblioteca = bibliotecaDoReceptor(resultado, textoAntesMembro);
    const membro = biblioteca && membrosDaBiblioteca(biblioteca).find((descricao) => descricao.nome === palavra);
    return biblioteca && membro ? { biblioteca, membro } : undefined;
}
