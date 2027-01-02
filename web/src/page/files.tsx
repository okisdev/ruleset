import {
  BuildingOfficeIcon,
  ChevronRightIcon,
  ContactBookIcon,
  CreditCardIcon,
  DatabaseIcon,
  DownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileIcon,
  GlobeIcon,
  KeyIcon,
  LinkIcon,
  LocomotiveIcon,
  MapPinIcon,
  PhoneIcon,
  PlaneIcon,
  RadioTowerIcon,
  StoreIcon,
  TerminalIcon,
} from '@mokiea/react/icon';
import * as Menu from '@mokiea/react/menu';
import { Segmented } from '@mokiea/react/segmented';
import { type ReactNode, useState } from 'react';
import { BASE, stationsIn } from './directory.ts';
import { useWords } from './language.ts';
import { Sign } from './mark.tsx';
import { Fact, Go, Head, type Shared } from './panel.tsx';
import { tellCopied } from './tell.ts';

const BOOKS = ['all', 'cn', 'hk'] as const;
const HOST = new URL(BASE).host;

/** One file. The whole row opens what can be done with it. */
function FileRow({ sign, name, total, file }: { sign: ReactNode; name: string; total: string; file: string }) {
  const words = useWords();
  const { data } = words;
  const address = `${BASE}catalog/${file}`;
  const local = `/latest/catalog/${file}`;
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => tellCopied(true, what, words),
      () => tellCopied(false, what, words),
    );
  return (
    <Menu.Root
      label={file}
      trigger={({ open, toggle }) => (
        <button type="button" data-item aria-haspopup="menu" aria-expanded={open} onClick={toggle}>
          <i aria-hidden>{sign}</i>
          <b>{name}</b>
          <span>{total}</span>
          <small>{file}</small>
          <EllipsisIcon />
        </button>
      )}
    >
      <Menu.Content>
        <Menu.Item icon={<LinkIcon />} onSelect={() => copy(address, data.link)}>
          {words.copy(data.link)}
        </Menu.Item>
        <Menu.Item icon={<TerminalIcon />} onSelect={() => copy(`curl -O ${address}`, data.command)}>
          {words.copy(data.command)}
        </Menu.Item>
        <Menu.Separator />
        <Menu.Item
          icon={<DownloadIcon />}
          onSelect={() => Object.assign(document.createElement('a'), { href: local, download: file }).click()}
        >
          {data.download}
        </Menu.Item>
        <Menu.Item icon={<ExternalLinkIcon />} onSelect={() => window.open(local, '_blank', 'noopener')}>
          {data.view}
        </Menu.Item>
      </Menu.Content>
    </Menu.Root>
  );
}

/** What the page is made of, to take away. */
export function Files({ directory, go }: Shared) {
  const { tag, data } = useWords();
  const files = [
    ['brands', StoreIcon, directory.brands.length, 'brands.json'],
    ['cardNetworks', CreditCardIcon, directory.cardNetworks.length, 'card-networks.json'],
    ['carriers', RadioTowerIcon, directory.carriers.length, 'carriers.json'],
    ['airlines', PlaneIcon, directory.airlines.length, 'airlines.json'],
    ['flightDays', PlaneIcon, directory.flightDays, 'flight-days.json'],
    ['flights', PlaneIcon, directory.flightLegs, 'flights.json'],
    ['flightHistory', DatabaseIcon, directory.flightArchives, 'flights/history.json'],
    ['profiles', PlaneIcon, directory.aircraftRecords, 'aircraft.json'],
    ['aircraftTypes', PlaneIcon, directory.aircraftTypes, 'aircraft-types.json'],
    ['guide', BuildingOfficeIcon, directory.guide.total, 'airport-guide.json'],
    ['airports', BuildingOfficeIcon, directory.airports.length, 'airports.json'],
    ['stations', LocomotiveIcon, stationsIn(directory, undefined), 'stations/index.json'],
    ['cities', MapPinIcon, directory.cities.length, 'cities.json'],
    ['callingCodes', PhoneIcon, directory.callingCodes.length, 'calling-codes.json'],
    ['domains', GlobeIcon, directory.brands.reduce((total, { domains }) => total + domains.length, 0), 'services.json'],
  ] as const;
  return (
    <>
      <Head
        title={data.title}
        mark={
          <Sign>
            <DatabaseIcon />
          </Sign>
        }
        wide
        go={go}
      />
      <ul className="rows files">
        {files.map(([name, Icon, total, file]) => (
          <li key={name}>
            <FileRow sign={<Icon />} name={data[name]} total={total.toLocaleString(tag)} file={file} />
          </li>
        ))}
        <li>
          <Go to={{ data: 'contacts' }} go={go}>
            <i aria-hidden>
              <ContactBookIcon />
            </i>
            <b>{data.contacts}</b>
            <span>{directory.books.all.toLocaleString(tag)}</span>
            <ChevronRightIcon />
          </Go>
        </li>
        <li>
          <a data-item href="/latest/NOTICE.txt">
            <i aria-hidden>
              <FileIcon />
            </i>
            <b>{data.license}</b>
            <span>CC BY 4.0</span>
            <ChevronRightIcon />
          </a>
        </li>
      </ul>
    </>
  );
}

export function Contacts({ directory, go }: Shared) {
  const [book, setBook] = useState<(typeof BOOKS)[number]>('all');
  const { data } = useWords();
  const file = `${BASE}contacts/${book}.vcf`;
  return (
    <>
      <Head
        title={data.contacts}
        mark={
          <Sign>
            <ContactBookIcon />
          </Sign>
        }
        note={data.calls}
        back={{ data: 'files' }}
        go={go}
      />
      <div className="books">
        <Segmented
          label={data.book}
          value={book}
          onChange={setBook}
          options={BOOKS.map((value) => ({ value, label: data.books[value], count: directory.books[value] }))}
        />
      </div>
      <dl className="facts">
        <Fact sign={<LinkIcon />} label="CardDAV" values={[book === 'all' ? HOST : `https://${HOST}/dav/${book}/`]} />
        <div>
          <dt>
            <KeyIcon />
            {data.signIn}
          </dt>
          <dd>
            <span>{data.anyone}</span>
          </dd>
        </div>
        <Fact
          sign={<FileIcon />}
          label={data.file}
          values={[file]}
          href={() => `/latest/contacts/${book}.vcf`}
          show={() => `${book}.vcf`}
        />
      </dl>
    </>
  );
}
