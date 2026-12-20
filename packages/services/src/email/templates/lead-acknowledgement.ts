/**
 * «We received your request»: the answer a person gets right after sending a
 * form that asks to be contacted. It is a reply to their own request, not
 * marketing, so it sells nothing and promises no deadline.
 *
 * Nothing the person typed appears in it (no name, no message): anyone can put
 * someone else's address in a public form, and this must not become a way to
 * send that person a text. Formal register (usted): we do not know them yet.
 */
export function leadAcknowledgementEmail(params: {
  /** The product whose form they used, as they know it: «Avala», «Nauta». */
  product: string
}): { subject: string; html: string; preheader: string } {
  const { product } = params
  const paragraph = 'color:#374151;font-size:15px;line-height:1.6;margin:0 0 16px;'
  return {
    subject: `Recibimos su solicitud en ${product}`,
    preheader: 'Una persona de nuestro equipo la leerá y le responderá por correo.',
    html: `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:0;padding:0;background:#ffffff;">
  <div style="max-width:560px;margin:0 auto;padding:32px 16px;">
    <p style="${paragraph}">Hola:</p>
    <p style="${paragraph}">
      Recibimos la solicitud que envió desde el formulario de ${product}. Una persona de nuestro
      equipo la leerá y le responderá por correo.
    </p>
    <p style="${paragraph}">
      Si quiere agregar algo, responda a este mensaje.
    </p>
    <p style="${paragraph}">
      Si usted no envió esta solicitud, puede ignorar este correo.
    </p>
    <p style="${paragraph}">Equipo de MADFAM</p>
    <p style="color:#6b7280;font-size:12px;line-height:1.5;margin:32px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;">
      Innovaciones MADFAM S.A.S. de C.V. · Cuernavaca, Morelos, México ·
      <a href="https://www.madfam.io/privacy" style="color:#374151;text-decoration:underline;">Aviso de Privacidad</a>
    </p>
  </div>
</body>
</html>`,
  }
}
