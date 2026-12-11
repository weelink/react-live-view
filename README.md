Dan ondersteunen we vanaf het begin zowel **default exports als named exports**. Elk geëxporteerd component krijgt een eigen interne componentreferentie, zodat imports aan serverzijde blijven werken zonder de clientmodule daar uit te voeren.

De `"use client"`-grens blijft daarbij helder: servercomponenten mogen clientcomponenten nesten en server-rendered children meegeven, maar functies en callbacks gaan in deze eerste versie niet over die grens.

Ik kies dus voor een AST-gebaseerde analyse van de exports, niet voor regex-parsing. Daarmee kunnen we ook `export { Foo as Bar }`, meerdere named exports en default exports correct afhandelen zonder de oorspronkelijke clientmodule aan de serverkant uit te voeren.

De huidige renderer kan de speciale componentreferentie als hostnode opnemen; daarvoor hoeven we de React reconciler zelf niet uit te breiden. De protocolsnapshot krijgt wel een expliciet `client-component`-node type.Ik splits de implementatie in twee stappen:

1. **Servergrens:** `"use client"` herkennen, de module-exports AST-gebaseerd omzetten naar interne componentreferenties en die als apart node-type in het Host Tree-protocol serialiseren. Servercode voert de clientmodule daarbij niet uit.
2. **Browserkant:** de originele module laden, de juiste default of named export koppelen aan de referentie en de clientcomponent renderen met de server-rendered children als `children`.

Ik begin met stap 1. Zo kunnen we eerst de modulegrens en het protocol goed vastleggen, zonder alvast een halve browser-renderer te bouwen.
