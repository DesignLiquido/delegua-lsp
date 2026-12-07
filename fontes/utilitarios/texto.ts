import { IntervaloPalavraInterface } from "../interfaces";

const REGEX_CARACTERE_PALAVRA = /[_a-zA-Z0-9]/;

/**
 * Identifica a palavra (sequência de caracteres `[_a-zA-Z0-9]`) que contém a
 * posição informada na linha. Retorna `undefined` se a posição não estiver
 * sobre um caractere de palavra.
 */
export function obterPalavraNoIntervalo(linha: string, caractere: number): IntervaloPalavraInterface | undefined {
    if (!REGEX_CARACTERE_PALAVRA.test(linha[caractere] ?? '')) {
        return undefined;
    }

    let inicio = caractere;
    while (inicio > 0 && REGEX_CARACTERE_PALAVRA.test(linha[inicio - 1])) {
        inicio--;
    }

    let fim = caractere;
    while (fim < linha.length && REGEX_CARACTERE_PALAVRA.test(linha[fim])) {
        fim++;
    }

    return { palavra: linha.slice(inicio, fim), inicio, fim };
}

/**
 * Coluna (a partir de 0, como no LSP) em que começa o símbolo. As colunas dos
 * símbolos do lexador de Delégua começam em 1; sem coluna, devolve 0.
 */
export function colunaDoSimbolo(simbolo: { colunaInicio?: number } | undefined): number {
    const coluna = Number(simbolo?.colunaInicio);
    return Number.isFinite(coluna) && coluna > 0 ? coluna - 1 : 0;
}
