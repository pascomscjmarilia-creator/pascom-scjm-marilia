# Pascom — Paróquia Sagrado Coração de Jesus (Marília/SP)

Páginas da Pastoral da Comunicação, publicadas no GitHub Pages:
https://pascomscjmarilia-creator.github.io/pascom-scjm-marilia/

| Página | Para quê |
|---|---|
| `agente-pascom-novo.html` | Cadastro de **novos** agentes (com foto) |
| `agente-pascom-ativo.html` | Cadastro de agentes **já ativos** (com foto). **Uso interno**: o link é passado pela equipe da Pascom diretamente aos agentes; não aparece no menu, não é enviado pelo chat do WhatsApp e não é divulgado em cartazes (a página pede aos buscadores que não a indexem) |
| `painel.html` | **Painel interno** dos agentes (novos e ativos): fotos, fichas, status. Login Google (só contas autorizadas) |
| `ata-pascom.html` | *(fora de produção por ora, sem link no menu)* Confirmação de presença nas reuniões (código no WhatsApp + assinatura no dedo) |
| `ata-pascom-redigir.html` | *(fora de produção por ora, sem link no menu)* Redação da ata (só quem tem "Redige ata" na planilha) |

## Como funciona
- As páginas são estáticas. Os dados **não ficam neste repositório**: as páginas enviam para o n8n (webhooks), que grava na planilha **Pascom_Cadastros_e_Atas** (Google Sheets) e guarda as fotos/assinaturas no Drive.
- Os agentes novos e ativos ficam juntos na aba `Agentes` da planilha; a coluna de status diferencia cada um.
- Os endereços dos webhooks e o primeiro encontro dos novos agentes ficam no bloco `CONFIG` no topo do script de cada página.
- Quem vê o painel: as contas da aba `Acesso_Painel` da planilha, que também precisa estar compartilhada no Google com a pessoa. Para liberar ou desativar alguém, mude essa aba (não é preciso mexer no código). A lista `ALLOWED_EMAILS` em `painel-pascom.js` é só a conta de reserva.

## Situação (02/12/2026)
Este é o repositório **oficial** da Pascom. As páginas da Pascom foram retiradas do repositório `paroquia-documentos`.

## Cuidados
- Repositório público (necessário para o GitHub Pages gratuito): **nunca** colocar aqui senhas, chaves, tokens, planilhas ou dados pessoais.
- Correção pequena: editar o arquivo pelo lápis e conferir na aba Preview antes do commit. Arquivo novo ou imagem: enviar com o mesmo nome.
- Depois de mudar `style.css` ou um arquivo `.js`, trocar o número depois de `?v=` nas páginas que o usam.
