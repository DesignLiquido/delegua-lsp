// Ponto de entrada público do pacote @designliquido/delegua-lsp
export { executarAnalises, garantirResultadoAnalise, criarClassesNativasDelegua, extensaoCanonica, EXTENSOES_SUPORTADAS } from './analisador';
export { AnalisadorSemanticoTestes } from './analise/analisador-semantico-testes';
export { proverItensCompletude, proverDefinicao, proverReferencias, prepareRename, provideRenameEdits } from './capacidades';
export * from './interfaces/ambiente-lsp-interface';
export * from './interfaces/documento-lsp-interface';
export * from './interfaces/entrada-diretorio-interface';
export * from './interfaces/manipulador-caminhos-interface';
export * from './interfaces/resultado-analise-interface';
export * from './interfaces/sistema-arquivos-interface';
export * from './interfaces/opcoes-analise-interface';
