# Desenhar no mapa

WebGIS para desenhar sobre o mapa, salvar no próprio aparelho (também sem internet) e converter coordenadas entre lat/long e UTM. Usa o mesmo visual do WebGIS do Projeto 1.

## O que tem

- **Desenho**: ponto, linha, área (polígono), retângulo e círculo, com opção de mão livre e imã nos vértices
- **Edição**: clique numa feição para dar nome, descrição e cor, arrastar para mover e puxar os vértices; desfazer e refazer (Ctrl+Z / Ctrl+Y)
- **Medidas** automáticas: comprimento, área (m² e ha), perímetro, raio e coordenadas UTM
- **Ponto pelo GPS** do celular, com a precisão anotada na descrição
- **Salvar**: tudo é gravado automaticamente no navegador do aparelho, em vários desenhos com nome
- **Baixar** em Shapefile (.zip), GeoJSON, KML ou CSV com os vértices em UTM
- **Abrir** GeoJSON ou KML e juntar ao desenho
- **Conversor de coordenadas**: lat/long → UTM e UTM → lat/long, em graus decimais ou graus/minutos/segundos, com fuso automático ou escolhido, e conversão de listas
- **Sem internet**: o app abre e salva normalmente; o mapa de fundo da área que você guardar antes também aparece

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html` | estrutura da página |
| `style.css` | tema (o mesmo do WebGIS do Projeto 1, com os acréscimos no final) |
| `app.js` | mapa, desenho, salvamento, exportação, conversor; configuração no início |
| `utm.js` | conversão lat/long ↔ UTM (SIRGAS 2000 / GRS 80, séries de Krüger) |
| `shapefile.js` | gera o shapefile e o .zip sem bibliotecas externas |
| `sw.js` | guarda o app e o mapa de fundo para uso offline |
| `manifest.webmanifest`, `icons/` | permitem instalar como aplicativo no celular |
| `vendor/` | OpenLayers 9.2.4 local (o app não depende de CDN para abrir) |

## Como publicar

Envie a pasta inteira para o GitHub Pages ou o Netlify, como no WebGIS do Projeto 1. O uso offline completo (abrir sem internet e mapa de fundo guardado) **só funciona pelo endereço https**.

Com duplo clique no `index.html` o app também abre e salva os desenhos, mas não guarda o mapa de fundo nem usa o GPS (o navegador só libera esses recursos em https).

## Usar em campo sem internet

1. Com internet, abra o endereço do app no celular.
2. Na aba **Mapa**, enquadre a área de trabalho e toque em **Guardar a área visível do mapa**.
3. Opcional: no menu do navegador, use **Adicionar à tela inicial** para abrir como aplicativo.
4. Em campo, abra o app normalmente: os desenhos e o mapa guardado aparecem mesmo sem sinal.

Ao voltar, baixe o desenho em Shapefile ou GeoJSON pela aba **Salvar**. Os desenhos ficam no navegador daquele aparelho: limpar os dados do site apaga tudo, então baixe uma cópia dos trabalhos importantes.

## Sobre as coordenadas

- O datum é o **SIRGAS 2000**. Para o mapa e o GPS ele coincide com o WGS 84 (diferença de centímetros).
- O shapefile pode sair em SIRGAS 2000 / UTM (fuso automático pelo centro do desenho, ou o fuso escolhido), em SIRGAS 2000 geográficas ou em WGS 84. O `.prj` vai junto, e o QGIS reconhece o sistema ao abrir.
- O CSV usa ponto e vírgula entre colunas e vírgula nos decimais (padrão do Excel em português). No QGIS, em *Texto delimitado*, marque **Separador decimal é vírgula**.
- Comprimentos e áreas mostrados no app são medidos sobre o terreno (cálculo esférico). Podem diferir alguns décimos de por cento da área calculada no QGIS sobre a projeção UTM.

## Ao alterar o app

Depois de mudar qualquer arquivo, aumente `VERSAO` no início do `sw.js` (por exemplo, `v2`). Assim os aparelhos que já usam o app baixam a versão nova.
