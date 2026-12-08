WebGIS que permite criar feições sobre o mapa e salvar no próprio aparelho (também sem internet) e converter coordenadas entre lat/long e UTM.

## O que tem

- **Desenho (criar feição)**: ponto, linha, área (polígono), retângulo e círculo, com opção de mão livre e imã nos vértices
- **Edição**: clique numa feição para dar nome, descrição e cor, arrastar para mover e puxar os vértices; desfazer e refazer (Ctrl+Z / Ctrl+Y)
- **Rótulo no mapa** à escolha: nome, descrição, tipo, comprimento/área ou qualquer atributo da tabela de um shapefile importado (guardado em cada desenho)
- **Medidas** automáticas: comprimento, área (m² e ha), perímetro, raio e coordenadas UTM
- **Ponto pelo GPS** do celular, com a precisão anotada na descrição
- **Salvar**: tudo é gravado automaticamente no navegador do aparelho, em vários desenhos com nome
- **Baixar** em Shapefile (.zip), KML ou CSV com os vértices em UTM
- **Upload** (aba própria): escolha ou arraste Shapefile (.zip ou .shp/.dbf/.prj soltos), KML ou KMZ (Google Earth) para juntar ao desenho; a aba lista o que foi enviado, quantas feições chegaram e de que sistema foram convertidas. O sistema de coordenadas do arquivo é convertido automaticamente para lat/long (UTM, SAD69, Córrego Alegre, Aratu, Policônica, Albers, Lambert, Web Mercator...). Se o arquivo não disser o sistema (sem `.prj`, coordenadas em metros), o app pergunta o fuso ou o código EPSG
- **Conversor de coordenadas**: lat/long → UTM e UTM → lat/long, em graus decimais ou graus/minutos/segundos, com fuso automático ou escolhido, e conversão de listas
- **Sem internet**: o app abre e salva normalmente; o mapa de fundo da área que você guardar antes também aparece


1. Com internet, abra o endereço do app no celular.
2. Na aba **Mapa**, enquadre a área de trabalho e toque em **Guardar a área visível do mapa**.
3. Opcional: no menu do navegador, use **Adicionar à tela inicial** para abrir como aplicativo.
4. Em campo, abra o app normalmente: os desenhos e o mapa guardado aparecem mesmo sem sinal.

Ao voltar, baixe o desenho em Shapefile ou KML pela aba **Salvar**. Os desenhos ficam no navegador daquele aparelho: limpar os dados do site apaga tudo, então baixe uma cópia dos trabalhos importantes.

## Sobre as coordenadas

- O datum é o **SIRGAS 2000**. Para o mapa e o GPS ele coincide com o WGS 84 (diferença de centímetros).
- O shapefile pode sair em SIRGAS 2000 / UTM (fuso automático pelo centro do desenho, ou o fuso escolhido), em SIRGAS 2000 geográficas ou em WGS 84. O `.prj` vai junto, e o QGIS reconhece o sistema ao abrir.
- O CSV usa ponto e vírgula entre colunas e vírgula nos decimais (padrão do Excel em português). No QGIS, em *Texto delimitado*, marque **Separador decimal é vírgula**.
- Comprimentos e áreas mostrados no app são medidos sobre o terreno (cálculo esférico). Podem diferir alguns décimos de por cento da área calculada no QGIS sobre a projeção UTM.

