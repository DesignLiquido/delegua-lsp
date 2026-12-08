/**
 * Formato de `definicoes-modulos.json`, publicado por cada realização (`delegua-llvm`,
 * `delegua-node`) com as assinaturas e a documentação dos módulos embutidos
 * (`importar("rede")`, `importar("json")`, ...).
 */

export interface DefinicaoArgumentoModulo {
    nome: string;
    tipo: string;
    documentacao?: string;
    /** Falso para argumentos opcionais. Padrão: verdadeiro. */
    obrigatorio?: boolean;
}

export interface DefinicaoMembroModulo {
    argumentos: DefinicaoArgumentoModulo[];
    tipoRetorno: string;
    documentacao?: string;
    /** Membro lido sem chamada (`argumentos.quantidade`). */
    ehValor?: boolean;
}

export interface DefinicaoPropriedadeClasseModulo {
    tipo: string;
    documentacao?: string;
}

export interface DefinicaoClasseModulo {
    documentacao?: string;
    propriedades?: { [nome: string]: DefinicaoPropriedadeClasseModulo };
    metodos: { [nome: string]: DefinicaoMembroModulo };
}

export interface DefinicaoModulo {
    documentacao?: string;
    membros: { [nome: string]: DefinicaoMembroModulo };
    classes?: { [nome: string]: DefinicaoClasseModulo };
}

export interface DefinicoesModulosInterface {
    versaoFormato: number;
    realizacao: string;
    modulos: { [nome: string]: DefinicaoModulo };
}

/** Versão do formato que este leitor entende. */
export const VERSAO_FORMATO_DEFINICOES_MODULOS = 1;
