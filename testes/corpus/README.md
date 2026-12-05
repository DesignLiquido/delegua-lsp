# Corpus de diagnósticos

Código Delégua de projetos reais, usado por `testes/corpus.test.ts` para medir a
qualidade dos diagnósticos (erros e avisos) produzidos pelo servidor.

| Pasta | Origem | Commit |
| --- | --- | --- |
| `pacote-delegua/` | [DesignLiquido/pacote-delegua](https://github.com/DesignLiquido/pacote-delegua) (`fontes/`, `testes/`) | `174936c` |
| `delegua-llvm/` | [DesignLiquido/delegua-llvm](https://github.com/DesignLiquido/delegua-llvm) (`benchmarks/`, `exemplos/delegua/`, `testes/`) | `70e18a8` |

Os arquivos são cópias sem alterações. Alguns arquivos de `delegua-llvm/testes/exemplos/importacoes/`
contêm erros intencionais. Os manifestos `pacoteca.jsonc` das pastas `pacotes/` também
são copiados, para que importações de pacotes (`importar { A } de "sondagem"`) sejam
resolvidas como no projeto original.

O teste analisa cada arquivo com acesso ao sistema de arquivos, como o servidor faz:
importações de arquivos e de pacotes são resolvidas a partir da cópia no corpus.

## `esperado.json`

Lista de todos os diagnósticos que o servidor produz hoje para o corpus. Cada um é
classificado à mão:

- `verdadeiro`: o diagnóstico aponta um problema real no código;
- `falso-positivo`: o código está correto e o diagnóstico não deveria existir;
- `nao-classificado`: ainda não avaliado (o teste falha enquanto houver algum).

O campo `nota` explica a causa. O teste falha com qualquer diferença entre o que o
servidor produz e o arquivo, e informa o total de falsos positivos conhecidos.

Depois de uma mudança que altera diagnósticos:

```sh
ATUALIZAR_CORPUS=1 yarn jest testes/corpus.test.ts
```

Isso regrava o arquivo, mantendo as classificações dos diagnósticos que continuam
existindo e marcando os novos como `nao-classificado`. Revise o diff e classifique os novos.

## Atualizar o corpus

Copie de novo os arquivos `.delegua` das pastas acima (e os `pacoteca.jsonc` das pastas `pacotes/`), atualize os commits nesta tabela,
regrave `esperado.json` e classifique os diagnósticos novos.
