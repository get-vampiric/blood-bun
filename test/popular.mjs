// Popular packages behind the bridge. Blood has no code for any of them.
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import ExcelJS from 'exceljs'
import { marked } from 'marked'
import nodemailer from 'nodemailer'
import { PDFDocument } from 'pdf-lib'
import sharp from 'sharp'
import twilio from 'twilio'

const s3 = new S3Client({ region: 'eu-west-2', credentials: { accessKeyId: 'test', secretAccessKey: 'test' } })
const mail = nodemailer.createTransport({ streamTransport: true, buffer: true })

export default {
  // Functions that take and return plain data need only their name.
  marked,
  twilio,
  // Classes and binary data need a few lines. Files travel as base64 text.
  email: async (message) => (await mail.sendMail(message)).message.toString(),
  uploadLink: (Bucket, Key) => getSignedUrl(s3, new PutObjectCommand({ Bucket, Key }), { expiresIn: 60 }),
  thumbnail: async (svg, width) => (await sharp(Buffer.from(svg)).resize(width).png().toBuffer()).toString('base64'),
  async sheet(rows) {
    const book = new ExcelJS.Workbook()
    book.addWorksheet('Sales').addRows(rows)
    return Buffer.from(await book.xlsx.writeBuffer()).toString('base64')
  },
  async pdf(text) {
    const doc = await PDFDocument.create()
    doc.addPage().drawText(text)
    return doc.saveAsBase64()
  },
}
