import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyUrl, distinctiveTokens, EXCLUDE_DOMAINS, looksLocal, nameMatch, registrable } from '../../src/discovery/classify';

test('dominio registrable: sufijos argentinos y subdominios', () => {
  assert.equal(registrable('www.hotelportalaurorafsa.test'), 'hotelportalaurorafsa.test');
  assert.equal(registrable('www.hotelneofsa.test'), 'hotelneofsa.test');
  assert.equal(registrable('m.facebok.com'), 'facebok.com');
  assert.equal(registrable('tienda.empresa.com.ar'), 'empresa.com.ar');
});

test('clasificación: redes, portales, marketplaces y directorios no son sitio propio; los errores de tipeo tampoco', () => {
  const k = (u: string) => classifyUrl(u).kind;
  assert.equal(k('https://www.instagram.com/hotelx'), 'red-social');
  assert.equal(k('https://m.facebok.com/HotelIslaBonitaPy'), 'red-social', 'facebok.com');
  assert.equal(k('https://inmuebles.mercadolibre.com.ar/formosa/inmobiliaria/'), 'marketplace');
  assert.equal(k('https://www.zonaprop.com.ar/casas-venta-formosa-fo.html'), 'portal');
  assert.equal(k('https://www.booking.com/city/ar/formosa.html'), 'portal');
  assert.equal(k('https://www.paginasamarillas.com.ar/fichas/x'), 'directorio');
  assert.equal(k('https://www.jusformosa.gob.ar/fx/x.pdf'), 'gobierno');
  assert.equal(k('https://sites.google.com/view/mi-negocio'), 'plataforma-gratuita');
  assert.equal(k('https://www.ejemplo-motors.test/'), 'propio-candidato');
  assert.equal(k('hotelportalaurorafsa.test'), 'propio-candidato');
  assert.equal(k('http://'), 'otro');
  assert.ok(EXCLUDE_DOMAINS.length > 40 && EXCLUDE_DOMAINS.length <= 150 && EXCLUDE_DOMAINS.includes('booking.com'));
});

test('coincidencia de nombre y señal local', () => {
  assert.deepEqual(distinctiveTokens('Hotel Casa Grande Apart S.A.'), ['casa', 'grande']);
  assert.equal(nameMatch('Kyoto Automotores', 'Kyoto Nissan Formosa - ejemplo-motors.test').ratio, 1);
  assert.equal(nameMatch('Casa Grande Apart', 'Hotel en Formosa, reservas').ratio, 0);
  assert.equal(nameMatch('Hotel Portal Aurora', 'hotelportalaurorafsa.test').ratio, 1, 'dominio con las palabras pegadas');
  assert.ok(looksLocal('Av. 25 de Mayo, Formosa') && looksLocal('Tel (0370) 442-0000') && !looksLocal('Posadas, Misiones'));
});
