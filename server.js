const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

app.post('/api/scrape', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: 'URL requerida' });

    try {
        // Le decimos a la tienda que somos un navegador real
        const { data } = await axios.get(url, {
            headers: { 
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept-Language': 'es-MX,es;q=0.9'
            }
        });
        const $ = cheerio.load(data);

        // 🎯 Lógica de extracción de precio mejorada
        let rawPrice = null;

        // 1) JSON-LD (application/ld+json) suele contener ofertas con precio
        const ld = [];
        $('script[type="application/ld+json"]').each((i, el) => {
            try {
                const txt = $(el).contents().text().trim();
                if (txt) {
                    const parsed = JSON.parse(txt);
                    ld.push(parsed);
                }
            } catch (e) { /* ignorar JSON inválido */ }
        });
        // Buscar price dentro de objetos LD
        function findPriceInObject(obj) {
            if (!obj || typeof obj !== 'object') return null;
            if (obj.price) return obj.price;
            if (obj.offers && typeof obj.offers === 'object') {
                if (obj.offers.price) return obj.offers.price;
                if (Array.isArray(obj.offers)) {
                    for (const o of obj.offers) if (o.price) return o.price;
                }
            }
            for (const k of Object.keys(obj)) {
                const val = obj[k];
                if (typeof val === 'object') {
                    const found = findPriceInObject(val);
                    if (found) return found;
                }
            }
            return null;
        }
        for (const entry of ld) {
            const p = findPriceInObject(entry);
            if (p) { rawPrice = String(p); break; }
        }

        // 2) Meta tags product:price or itemprop
        if (!rawPrice) rawPrice = $('meta[property="product:price:amount"]').attr('content') || $('meta[itemprop="price"]').attr('content') || $('meta[name="product:price:amount"]').attr('content') || null;

        // 3) Selectores específicos (MercadoLibre / Amazon) y atributos data-*
        if (!rawPrice) rawPrice = $('.ui-pdp-price__second-line .andes-money-amount__fraction').first().text().trim() || null;
        if (!rawPrice) rawPrice = $('.a-price .a-offscreen').first().text().trim() || null;
        if (!rawPrice) rawPrice = $('[data-price]').first().attr('data-price') || null;
        if (!rawPrice) rawPrice = $('[data-amount]').first().attr('data-amount') || null;

        // 4) Busqueda genérica en elementos que contengan la palabra "price" en la clase
        if (!rawPrice) {
            const candidate = $('[class*=price]').filter((i, el) => $(el).text().match(/\d/)).first().text().trim();
            if (candidate) rawPrice = candidate;
        }

        // 5) Normalizar: extraer el primer fragmento que parezca precio (símbolo + número)
        if (rawPrice) {
            const m = rawPrice.match(/[$€£]?\s*[\d,.]+/);
            if (m) rawPrice = m[0].trim();
            // Si es solo número sin símbolo, añadir $ para claridad (pero solo si parece un entero sin separadores)
            const numericOnly = rawPrice.replace(/[\s,$€£.]/g, '');
            if (!rawPrice.match(/[$€£]/) && !isNaN(numericOnly)) {
                rawPrice = '$' + rawPrice;
            }
        }

        // Extracción de título e imagen (añadiendo selectores de ML)
        const result = {
            title: $('h1.ui-pdp-title').text().trim() || $('h1').first().text().trim() || $('title').text(),
            price: rawPrice || 'Precio no encontrado',
            description: $('p.ui-pdp-description__content').text().trim() || $('meta[name="description"]').attr('content') || '',
            image: $('meta[property="og:image"]').attr('content') || $('.ui-pdp-gallery__figure img').attr('src') || $('img').first().attr('src'),
            url: url
        };

        res.json(result);
    } catch (error) {
        console.error("Error scrapeando:", error.message);
        res.status(500).json({ error: 'No se pudo obtener la información de la tienda.' });
    }
});
app.listen(3000, () => console.log('API corriendo en http://localhost:3000'));